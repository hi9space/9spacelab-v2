import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgTransactionRunner } from '../src/db/pool.js';
import { DependencyGraphService } from '../src/dependencies/dependency-graph.service.js';
import { OrderingService } from '../src/ordering/ordering.service.js';
import { OutboxDispatcherService } from '../src/outbox/outbox-dispatcher.service.js';
import type { EventBusAdapter, RealtimeEventEnvelope } from '../src/outbox/types.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

function waitFor(predicate: () => boolean, timeoutMs = 4000, intervalMs = 25): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting after ${timeoutMs}ms`));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

describe('Outbox Dispatcher Worker Integration (PostgreSQL LISTEN/NOTIFY + SKIP LOCKED)', () => {
  let pool: Pool;
  let workspaceId: string;
  let userId: string;
  let projectId: string;
  let sectionTodoId: string;
  let sectionDoneId: string;

  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    const seed = await resetSchemaAndSeed(pool);
    workspaceId = seed.workspaceId;
    userId = seed.userId;
    projectId = seed.projectId;
    sectionTodoId = seed.sectionIds[0];
    sectionDoneId = seed.sectionIds[1];
  });

  async function seedTask(title: string, rank: string, startAt?: string, dueAt?: string) {
    const t = await pool.query<{ id: string }>(
      `INSERT INTO tasks (workspace_id, title, primary_project_id, creator_id, start_at, due_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id::text AS id`,
      [workspaceId, title, projectId, userId, startAt ?? null, dueAt ?? null],
    );
    const taskId = t.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
       VALUES ($1, $2, $3, $4, $5, TRUE)`,
      [workspaceId, projectId, sectionTodoId, taskId, rank],
    );
    return taskId;
  }

  it('tự động đánh thức qua PostgreSQL LISTEN/NOTIFY và resolve đúng projectIds cho Move + DAG Shift', async () => {
    const delivered: RealtimeEventEnvelope[] = [];
    const bus: EventBusAdapter = {
      publish(event) {
        delivered.push(event);
      },
    };

    const dispatcher = new OutboxDispatcherService({
      pool,
      eventBus: bus,
      pollIntervalMs: 30000, // Cố tình đặt poll chậm để chứng minh wake-up đến từ PG NOTIFY
      enableListen: true,
    });

    await dispatcher.start();

    try {
      const txRunner = new PgTransactionRunner(pool);
      const ordering = new OrderingService(txRunner);
      const deps = new DependencyGraphService(txRunner);

      const t1 = await seedTask('Task 1', 'B', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z');
      const t2 = await seedTask('Task 2', 'F', '2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z');

      await ordering.moveTaskInProject({
        workspaceId,
        projectId,
        taskId: t1,
        targetSectionId: sectionDoneId,
        prevTaskId: null,
        nextTaskId: null,
        actorId: userId,
      });

      await deps.addDependency({
        workspaceId,
        blockingTaskId: t1,
        blockedTaskId: t2,
        actorId: userId,
      });

      await deps.shiftTaskDates({
        workspaceId,
        taskId: t1,
        newStartAt: '2026-12-02T00:00:00Z',
        newDueAt: '2026-12-03T00:00:00Z',
        shiftMode: 'MAINTAIN_BUFFER',
        actorId: userId,
      });

      await waitFor(() => delivered.length === 3, 2500);

      expect(delivered.map((e) => e.eventType)).toEqual([
        'task.section_changed',
        'task.dependency_added',
        'task.dates_shifted',
      ]);
      for (const ev of delivered) {
        expect(ev.projectIds).toEqual([projectId]);
      }

      const pendingLeft = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM outbox_events WHERE status <> 'published'`,
      );
      expect(Number(pendingLeft.rows[0]!.cnt)).toBe(0);
    } finally {
      await dispatcher.stop();
    }
  });

  it('đảm bảo FOR UPDATE SKIP LOCKED không phát trùng event khi chạy 2 worker song song', async () => {
    for (let i = 1; i <= 20; i++) {
      await pool.query(
        `INSERT INTO outbox_events (workspace_id, aggregate_type, aggregate_id, event_type, actor_id, payload)
         VALUES ($1, 'project_task', $2, 'task.moved', $3, $4::jsonb)`,
        [workspaceId, i, userId, JSON.stringify({ workspaceId, projectId, taskId: String(i) })],
      );
    }

    const seenByWorker1: string[] = [];
    const seenByWorker2: string[] = [];

    const w1 = new OutboxDispatcherService({
      pool,
      batchSize: 5,
      enableListen: false,
      eventBus: {
        async publish(event) {
          await new Promise((r) => setTimeout(r, 15));
          seenByWorker1.push(event.eventId);
        },
      },
    });

    const w2 = new OutboxDispatcherService({
      pool,
      batchSize: 5,
      enableListen: false,
      eventBus: {
        async publish(event) {
          await new Promise((r) => setTimeout(r, 15));
          seenByWorker2.push(event.eventId);
        },
      },
    });

    await Promise.all([w1.drainAll(), w2.drainAll()]);

    const combined = [...seenByWorker1, ...seenByWorker2];
    expect(combined).toHaveLength(20);
    expect(new Set(combined).size).toBe(20);

    const statusRes = await pool.query<{ published: string }>(
      `SELECT COUNT(*) FILTER (WHERE status = 'published')::text AS published FROM outbox_events`,
    );
    expect(Number(statusRes.rows[0]!.published)).toBe(20);
  });

  it('thực hiện exponential backoff khi lỗi và chuyển sang dead-letter failed khi vượt maxAttempts', async () => {
    const insertRes = await pool.query<{ id: string }>(
      `INSERT INTO outbox_events (workspace_id, aggregate_type, aggregate_id, event_type, actor_id, payload)
       VALUES ($1, 'task', 99, 'task.moved', $2, $3::jsonb)
       RETURNING id::text AS id`,
      [workspaceId, userId, JSON.stringify({ workspaceId, projectId, taskId: '99' })],
    );
    const eventId = insertRes.rows[0]!.id;

    const worker = new OutboxDispatcherService({
      pool,
      enableListen: false,
      maxAttempts: 2,
      eventBus: {
        publish() {
          throw new Error('Downstream sink timeout');
        },
      },
    });

    // Lần thử 1 -> backoff, vẫn giữ status = 'pending', attempts = 1
    const first = await worker.pollAndPublishBatch();
    expect(first).toEqual({ claimed: 1, published: 0, retried: 1, failed: 0 });

    const midRow = await pool.query<{
      status: string;
      attempts: number;
      last_error: string;
      is_future: boolean;
    }>(
      `SELECT status, attempts, last_error, (available_at > NOW()) AS is_future
       FROM outbox_events
       WHERE id = $1`,
      [eventId],
    );
    expect(midRow.rows[0]?.status).toBe('pending');
    expect(midRow.rows[0]?.attempts).toBe(1);
    expect(midRow.rows[0]?.last_error).toContain('Downstream sink timeout');
    expect(midRow.rows[0]?.is_future).toBe(true);

    // Kéo available_at về hiện tại để test lần thử thứ 2 chạm ngưỡng maxAttempts = 2 -> 'failed'
    await pool.query(`UPDATE outbox_events SET available_at = NOW() WHERE id = $1`, [eventId]);

    const second = await worker.pollAndPublishBatch();
    expect(second).toEqual({ claimed: 1, published: 0, retried: 0, failed: 1 });

    const finalRow = await pool.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM outbox_events WHERE id = $1`,
      [eventId],
    );
    expect(finalRow.rows[0]).toEqual({ status: 'failed', attempts: 2 });
  });
});
