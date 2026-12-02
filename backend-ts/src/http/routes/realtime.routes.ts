import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AuthService } from '../../auth/auth.service.js';
import type { RbacService } from '../../auth/rbac.service.js';
import type { AuthConfig } from '../../auth/types.js';
import { DomainError } from '../../common/errors.js';
import { resolveProjectIdsForOutboxEvent } from '../../outbox/project-event-resolver.js';
import type { RealtimeEventEnvelope } from '../../outbox/types.js';
import { getAuthContext } from '../plugins/auth.plugin.js';
import type { RealtimeHub } from '../../realtime/realtime-hub.js';

const numericId = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

const wsSubscribeMsgSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('subscribe'), projectId: numericId }),
  z.object({ action: z.literal('unsubscribe'), projectId: numericId }),
  z.object({ action: z.literal('ping') }),
]);

const sseQuerySchema = z.object({
  projectId: numericId,
  lastEventId: z.string().regex(/^\d+$/).optional(),
});

const wsQuerySchema = z.object({
  projectId: numericId.optional(),
  token: z.string().min(1).optional(),
});

interface ReplayRow {
  id: string;
  workspace_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  actor_id: string | null;
  payload: Record<string, unknown> | string;
  created_at: Date | string;
}

function parseJsonPayload(raw: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return raw ?? {};
}

export function registerRealtimeRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    authService: AuthService;
    authConfig: AuthConfig;
    rbac: RbacService;
    hub: RealtimeHub;
    requireAuth: preHandlerHookHandler;
    wsHeartbeatIntervalMs?: number;
  },
): void {
  const { pool, authService, authConfig, rbac, hub, requireAuth } = deps;
  const heartbeatMs = deps.wsHeartbeatIntervalMs ?? 25000;

  async function requireWsAuth(request: FastifyRequest): Promise<void> {
    const query = wsQuerySchema.safeParse(request.query);
    const cookieToken = request.cookies?.[authConfig.cookieName];
    const headerVal = (name: string): string | undefined => {
      const v = request.headers[name];
      return typeof v === 'string' ? v : undefined;
    };

    const queryToken = query.success ? query.data.token : undefined;
    const authorizationHeader =
      headerVal('authorization') ?? (queryToken ? `Bearer ${queryToken}` : undefined);

    request.authContext = await authService.authenticateRequest({
      authorizationHeader,
      cookieToken,
      bridgeUserId: headerVal('x-bridge-user-id'),
      bridgeWorkspaceId: headerVal('x-bridge-workspace-id'),
      bridgeTimestamp: headerVal('x-bridge-timestamp'),
      bridgeSignature: headerVal('x-bridge-signature'),
    });
  }

  /**
   * WebSocket Realtime Gateway (`GET /api/v2/ws`).
   * Client gửi `{ action: "subscribe", projectId }` và chỉ nhận event khi vượt qua RBAC.
   */
  app.get(
    '/api/v2/ws',
    { websocket: true, preHandler: [requireWsAuth] },
    (socket, request) => {
      const { user } = getAuthContext(request);
      const clientId = randomUUID();

      const client = hub.registerClient({
        id: clientId,
        user,
        transport: 'ws',
        send: (serialized) => {
          if (socket.readyState === socket.OPEN) {
            socket.send(serialized);
          }
        },
        close: () => {
          try {
            socket.close(1001, 'Server shutting down');
          } catch {
            // Ignore close failure
          }
        },
      });

      const sendJson = (payload: unknown) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(payload));
        }
      };

      const subscribeWithRbac = async (projectId: string) => {
        try {
          await rbac.assertCanAccessProject(user, projectId);
          hub.subscribeProject(client.id, projectId);
          sendJson({ type: 'subscribed', projectId });
        } catch (err) {
          const code = err instanceof DomainError ? err.code : 'FORBIDDEN';
          const message = err instanceof Error ? err.message : 'Không có quyền truy cập dự án.';
          sendJson({ type: 'error', code, projectId, message });
        }
      };

      sendJson({
        type: 'connected',
        clientId,
        userId: user.id,
        workspaceId: user.workspaceId,
      });

      const query = wsQuerySchema.safeParse(request.query);
      if (query.success && query.data.projectId) {
        void subscribeWithRbac(query.data.projectId);
      }

      const heartbeat = setInterval(() => {
        if (socket.readyState === socket.OPEN) {
          socket.ping();
        }
      }, heartbeatMs);
      heartbeat.unref?.();

      socket.on('message', (raw) => {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(raw.toString('utf8'));
        } catch {
          sendJson({ type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON frame.' });
          return;
        }

        const msgResult = wsSubscribeMsgSchema.safeParse(parsedJson);
        if (!msgResult.success) {
          sendJson({
            type: 'error',
            code: 'INVALID_MESSAGE',
            message: 'Unsupported WS action payload.',
          });
          return;
        }

        const msg = msgResult.data;
        if (msg.action === 'ping') {
          sendJson({ type: 'pong', ts: Date.now() });
          return;
        }
        if (msg.action === 'unsubscribe') {
          hub.unsubscribeProject(client.id, msg.projectId);
          sendJson({ type: 'unsubscribed', projectId: msg.projectId });
          return;
        }
        void subscribeWithRbac(msg.projectId);
      });

      socket.on('close', () => {
        clearInterval(heartbeat);
        hub.unregisterClient(client.id);
      });
    },
  );

  /**
   * SSE Fallback Stream (`GET /api/v2/events/stream?projectId=...`),
   * hỗ trợ reconnect tự động + replay thông qua header `Last-Event-ID`.
   */
  app.get('/api/v2/events/stream', { preHandler: [requireAuth] }, async (request, reply) => {
    const { projectId, lastEventId: queryLastId } = sseQuerySchema.parse(request.query);
    const { user } = getAuthContext(request);
    await rbac.assertCanAccessProject(user, projectId);

    const rawHeaderLastId = request.headers['last-event-id'];
    const headerLastId =
      typeof rawHeaderLastId === 'string' && /^\d+$/.test(rawHeaderLastId.trim())
        ? rawHeaderLastId.trim()
        : undefined;
    const lastEventId = headerLastId ?? queryLastId;

    const replayEnvelopes: RealtimeEventEnvelope[] = [];
    if (lastEventId) {
      const replayRes = await pool.query<ReplayRow>(
        `SELECT id::text AS id,
                workspace_id::text AS workspace_id,
                aggregate_type,
                aggregate_id::text AS aggregate_id,
                event_type,
                actor_id::text AS actor_id,
                payload,
                created_at
         FROM outbox_events
         WHERE workspace_id = $1
           AND status = 'published'
           AND id > $2
         ORDER BY id ASC
         LIMIT 100`,
        [user.workspaceId, lastEventId],
      );

      for (const row of replayRes.rows) {
        const payload = parseJsonPayload(row.payload);
        const affectedProjectIds = await resolveProjectIdsForOutboxEvent(pool, {
          workspaceId: row.workspace_id,
          eventType: row.event_type,
          payload,
        });
        if (!affectedProjectIds.includes(projectId)) continue;

        replayEnvelopes.push({
          type: 'workgraph.event',
          eventId: row.id,
          eventType: row.event_type,
          workspaceId: row.workspace_id,
          projectIds: affectedProjectIds,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          actorId: row.actor_id,
          payload,
          occurredAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : new Date(row.created_at).toISOString(),
        });
      }
    }

    const clientId = randomUUID();
    let closed = false;

    const writeSse = (chunk: string) => {
      if (closed || reply.raw.writableEnded) return;
      reply.raw.write(chunk);
    };

    const client = hub.registerClient({
      id: clientId,
      user,
      transport: 'sse',
      send: (serialized, envelope) => {
        writeSse(`id: ${envelope.eventId}\nevent: ${envelope.eventType}\ndata: ${serialized}\n\n`);
      },
      close: () => {
        if (closed) return;
        closed = true;
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      },
    });

    hub.subscribeProject(client.id, projectId);

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    writeSse('retry: 3000\n');
    writeSse(
      `event: connected\ndata: ${JSON.stringify({ clientId: client.id, projectId })}\n\n`,
    );

    for (const env of replayEnvelopes) {
      writeSse(
        `id: ${env.eventId}\nevent: ${env.eventType}\ndata: ${JSON.stringify(env)}\n\n`,
      );
    }

    const keepAlive = setInterval(() => {
      writeSse(': keepalive\n\n');
    }, heartbeatMs);
    keepAlive.unref?.();

    request.raw.on('close', () => {
      closed = true;
      clearInterval(keepAlive);
      hub.unregisterClient(client.id);
    });
  });
}
