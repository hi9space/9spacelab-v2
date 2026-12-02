import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { hashPassword } from '../src/auth/password.js';
import type { AuthConfig } from '../src/auth/types.js';
import { buildHttpApp } from '../src/http/app.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

const AUTH_CONFIG: AuthConfig = {
  jwtSecret: 'realtime-test-jwt-secret-key-32chars',
  bridgeSecret: 'realtime-test-bridge-secret-32chars',
  cookieName: 'ninespace_v2_token',
  sessionTtlSeconds: 3600,
};

interface SseParsedEvent {
  id?: string;
  event?: string;
  data: string;
}

class WsMessageQueue {
  private readonly items: Array<Record<string, unknown>> = [];
  private readonly waiters: Array<(msg: Record<string, unknown>) => void> = [];

  push(raw: string): void {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      this.items.push(parsed);
    }
  }

  async nextWhere(
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs = 3000,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const idx = this.items.findIndex(predicate);
      if (idx !== -1) {
        const [found] = this.items.splice(idx, 1);
        return found!;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for WS message. Buffered: ${JSON.stringify(this.items)}`);
      }

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          const wIdx = this.waiters.indexOf(onMsg);
          if (wIdx !== -1) this.waiters.splice(wIdx, 1);
          reject(new Error(`Timed out waiting for WS message. Buffered: ${JSON.stringify(this.items)}`));
        }, remaining);

        const onMsg = (msg: Record<string, unknown>) => {
          clearTimeout(timer);
          this.items.push(msg);
          resolve();
        };
        this.waiters.push(onMsg);
      });
    }
  }
}

function readSseStream(
  response: Response,
  onEvent: (ev: SseParsedEvent) => void,
): void {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';

  const pump = async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIdx: number;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);

          if (!block.trim() || block.startsWith(':')) continue;
          const ev: SseParsedEvent = { data: '' };
          for (const line of block.split('\n')) {
            if (line.startsWith('id:')) ev.id = line.slice(3).trim();
            else if (line.startsWith('event:')) ev.event = line.slice(6).trim();
            else if (line.startsWith('data:')) ev.data += line.slice(5).trim();
          }
          if (ev.data) {
            onEvent(ev);
          }
        }
      }
    } catch {
      // Aborted when test closes stream
    }
  };

  void pump();
}

function waitFor<T>(fn: () => T | undefined, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const val = fn();
      if (val !== undefined) {
        resolve(val);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting after ${timeoutMs}ms`));
        return;
      }
      setTimeout(tick, 20);
    };
    tick();
  });
}

describe('Realtime WebSocket & SSE Hub Integration Tests (with PG Outbox Dispatcher + RBAC)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let httpBase: string;
  let wsBase: string;
  let workspaceId: string;
  let projectId: string;
  let secTodoId: string;
  let secDoingId: string;
  let memberId: string;
  let memberToken: string;
  let viewerCookie: string;
  let outsiderToken: string;
  let taskAId: string;
  let taskBId: string;

  beforeAll(async () => {
    pool = createTestPool();
    app = await buildHttpApp({
      pool,
      authConfig: AUTH_CONFIG,
      logger: false,
      enableOutboxWorker: true,
      outboxOptions: {
        pollIntervalMs: 30000,
        enableListen: true,
      },
      wsHeartbeatIntervalMs: 60000,
    });
    httpBase = await app.listen({ port: 0, host: '127.0.0.1' });
    wsBase = httpBase.replace(/^http/, 'ws');
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  beforeEach(async () => {
    const seed = await resetSchemaAndSeed(pool);
    workspaceId = seed.workspaceId;
    projectId = seed.projectId;
    secTodoId = seed.sectionIds[0];
    secDoingId = seed.sectionIds[1];

    const phpHash = (await hashPassword('Secret123!', 4)).replace(/^\$2b\$/, '$2y$');
    const createUser = async (email: string) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (name, email, password, role, account_group)
         VALUES ($1, $1, $2, 'member', 'customer')
         RETURNING id::text AS id`,
        [email, phpHash],
      );
      return r.rows[0]!.id;
    };

    memberId = await createUser('ws-member@9space.test');
    const viewerId = await createUser('ws-viewer@9space.test');
    await createUser('ws-outsider@9space.test');

    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role)
       VALUES ($1, $2, 'member'), ($1, $3, 'viewer')`,
      [projectId, memberId, viewerId],
    );

    const insertTask = async (title: string, rank: string, startAt: string, dueAt: string) => {
      const t = await pool.query<{ id: string }>(
        `INSERT INTO tasks (workspace_id, title, primary_project_id, creator_id, start_at, due_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id::text AS id`,
        [workspaceId, title, projectId, memberId, startAt, dueAt],
      );
      const id = t.rows[0]!.id;
      await pool.query(
        `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
         VALUES ($1, $2, $3, $4, $5, TRUE)`,
        [workspaceId, projectId, secTodoId, id, rank],
      );
      return id;
    };

    taskAId = await insertTask('Realtime Task A', 'B', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z');
    taskBId = await insertTask('Realtime Task B', 'F', '2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z');

    const login = async (email: string) => {
      const res = await fetch(`${httpBase}/api/v2/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: email, password: 'Secret123!', workspaceId }),
      });
      const json = (await res.json()) as { data: { accessToken: string } };
      const setCookie = res.headers.get('set-cookie') ?? '';
      return { token: json.data.accessToken, cookie: setCookie.split(';')[0] ?? '' };
    };

    memberToken = (await login('ws-member@9space.test')).token;
    viewerCookie = (await login('ws-viewer@9space.test')).cookie;
    outsiderToken = (await login('ws-outsider@9space.test')).token;
  });

  it('từ chối kết nối chưa xác thực và chặn Outsider subscribe vào project không thuộc quyền', async () => {
    // 1. SSE chưa đăng nhập -> 401
    const unauthSse = await fetch(`${httpBase}/api/v2/events/stream?projectId=${projectId}`);
    expect(unauthSse.status).toBe(401);

    // 2. Outsider SSE -> 403
    const outsiderSse = await fetch(`${httpBase}/api/v2/events/stream?projectId=${projectId}`, {
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    expect(outsiderSse.status).toBe(403);

    // 3. WS chưa đăng nhập -> upgrade bị từ chối
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/api/v2/ws`);
        ws.on('open', () => {
          ws.close();
          reject(new Error('Expected unauthenticated WS to fail'));
        });
        ws.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(401);
          resolve();
        });
        ws.on('error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    // 4. Outsider WS subscribe projectId -> nhận error FORBIDDEN
    const ws = new WebSocket(`${wsBase}/api/v2/ws`, {
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    const queue = new WsMessageQueue();
    ws.on('message', (d) => queue.push(d.toString('utf8')));

    try {
      await queue.nextWhere((m) => m.type === 'connected');
      ws.send(JSON.stringify({ action: 'subscribe', projectId }));
      const errMsg = await queue.nextWhere((m) => m.type === 'error');
      expect(errMsg.code).toBe('FORBIDDEN');
    } finally {
      ws.close();
    }
  });

  it('đồng bộ tức thời qua WebSocket & SSE khi thực hiện Move O(1) và Shift Dates, kèm SSE Last-Event-ID replay', async () => {
    const memberWs = new WebSocket(`${wsBase}/api/v2/ws`, {
      headers: { authorization: `Bearer ${memberToken}` },
    });
    const viewerWs = new WebSocket(`${wsBase}/api/v2/ws?projectId=${projectId}`, {
      headers: { cookie: viewerCookie },
    });
    const memberQueue = new WsMessageQueue();
    const viewerQueue = new WsMessageQueue();
    memberWs.on('message', (d) => memberQueue.push(d.toString('utf8')));
    viewerWs.on('message', (d) => viewerQueue.push(d.toString('utf8')));

    const sseAbort = new AbortController();
    const sseEvents: SseParsedEvent[] = [];

    try {
      await memberQueue.nextWhere((m) => m.type === 'connected');
      memberWs.send(JSON.stringify({ action: 'subscribe', projectId }));
      await memberQueue.nextWhere((m) => m.type === 'subscribed' && m.projectId === projectId);
      await viewerQueue.nextWhere((m) => m.type === 'subscribed' && m.projectId === projectId);

      const sseRes = await fetch(`${httpBase}/api/v2/events/stream?projectId=${projectId}`, {
        headers: { cookie: viewerCookie },
        signal: sseAbort.signal,
      });
      expect(sseRes.status).toBe(200);
      readSseStream(sseRes, (ev) => sseEvents.push(ev));
      await waitFor(() => sseEvents.find((e) => e.event === 'connected'));

      // 1. Member kéo Task A sang secDoing -> cả WS & SSE nhận 'task.section_changed'
      const moveRes = await fetch(`${httpBase}/api/v2/projects/${projectId}/tasks/${taskAId}/move`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ targetSectionId: secDoingId }),
      });
      expect(moveRes.status).toBe(200);

      const wsEv1 = await memberQueue.nextWhere(
        (m) => m.type === 'workgraph.event' && m.eventType === 'task.section_changed',
      );
      const viewerWsEv1 = await viewerQueue.nextWhere(
        (m) => m.type === 'workgraph.event' && m.eventType === 'task.section_changed',
      );
      expect(wsEv1.eventId).toBe(viewerWsEv1.eventId);

      const sseEv1 = await waitFor(() =>
        sseEvents.find((e) => e.event === 'task.section_changed'),
      );
      expect(sseEv1.id).toBe(wsEv1.eventId);

      // 2. Tạo DAG A -> B rồi shift dates trên A -> nhận 'task.dates_shifted'
      await fetch(`${httpBase}/api/v2/tasks/${taskAId}/dependencies`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ blockedTaskId: taskBId }),
      });

      const shiftRes = await fetch(`${httpBase}/api/v2/tasks/${taskAId}/shift-dates`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({
          newStartAt: '2026-12-02T00:00:00Z',
          newDueAt: '2026-12-03T00:00:00Z',
          shiftMode: 'MAINTAIN_BUFFER',
        }),
      });
      expect(shiftRes.status).toBe(200);

      const wsShift = await memberQueue.nextWhere(
        (m) => m.type === 'workgraph.event' && m.eventType === 'task.dates_shifted',
      );
      const payload = wsShift.payload as { shiftedTasks: unknown[] };
      expect(payload.shiftedTasks).toHaveLength(2);

      await waitFor(() => sseEvents.find((e) => e.event === 'task.dates_shifted'));

      // 3. Ngắt SSE đầu tiên rồi reconnect với Last-Event-ID = wsEv1.eventId -> replay lại task.dependency_added & task.dates_shifted
      sseAbort.abort();
      const replayAbort = new AbortController();
      const replayed: SseParsedEvent[] = [];
      try {
        const replayRes = await fetch(`${httpBase}/api/v2/events/stream?projectId=${projectId}`, {
          headers: {
            cookie: viewerCookie,
            'last-event-id': String(wsEv1.eventId),
          },
          signal: replayAbort.signal,
        });
        expect(replayRes.status).toBe(200);
        readSseStream(replayRes, (ev) => replayed.push(ev));

        await waitFor(() => replayed.find((e) => e.event === 'task.dates_shifted'));
        expect(replayed.some((e) => e.event === 'task.dependency_added')).toBe(true);
        expect(replayed.some((e) => e.event === 'task.section_changed')).toBe(false);
      } finally {
        replayAbort.abort();
      }
    } finally {
      sseAbort.abort();
      memberWs.close();
      viewerWs.close();
    }
  });
});
