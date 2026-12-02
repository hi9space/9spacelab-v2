import { Client, type Pool, type PoolConfig } from 'pg';
import { resolveProjectIdsForOutboxEvent } from './project-event-resolver.js';
import type { EventBusAdapter, OutboxRecord, RealtimeEventEnvelope } from './types.js';

export interface OutboxDispatcherOptions {
  pool: Pool;
  eventBus: EventBusAdapter;
  channel?: string;
  batchSize?: number;
  pollIntervalMs?: number;
  maxAttempts?: number;
  enableListen?: boolean;
  listenConfig?: PoolConfig;
  onError?: (error: unknown) => void;
}

export interface DispatchBatchStats {
  claimed: number;
  published: number;
  retried: number;
  failed: number;
}

interface OutboxRow {
  id: string;
  workspace_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  actor_id: string | null;
  payload: Record<string, unknown> | string;
  attempts: number;
  created_at: Date | string;
}

function normalizePayload(raw: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return raw ?? {};
}

/**
 * Worker tiêu thụ `outbox_events` an toàn đồng thời (`FOR UPDATE SKIP LOCKED`),
 * kết hợp `PostgreSQL LISTEN/NOTIFY` để đánh thức < 100ms + fallback polling & exponential backoff.
 */
export class OutboxDispatcherService {
  private readonly pool: Pool;
  private readonly eventBus: EventBusAdapter;
  private readonly channel: string;
  private readonly batchSize: number;
  private readonly pollIntervalMs: number;
  private readonly maxAttempts: number;
  private readonly enableListen: boolean;
  private readonly listenConfig?: PoolConfig;
  private readonly onError: (error: unknown) => void;

  private listenClient: Client | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private draining = false;
  private drainAgain = false;

  constructor(options: OutboxDispatcherOptions) {
    this.pool = options.pool;
    this.eventBus = options.eventBus;
    this.channel = options.channel ?? 'workgraph_outbox';
    this.batchSize = options.batchSize ?? 50;
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.enableListen = options.enableListen ?? true;
    if (options.listenConfig !== undefined) {
      this.listenConfig = options.listenConfig;
    }
    this.onError =
      options.onError ??
      ((err) => {
        console.error('[OutboxDispatcher] Error:', err);
      });
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    if (this.enableListen) {
      await this.setupListener();
    }

    this.pollTimer = setInterval(() => {
      void this.triggerDrain();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();

    await this.triggerDrain();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.listenClient) {
      const client = this.listenClient;
      this.listenClient = null;
      await client.end().catch(() => undefined);
    }
  }

  /**
   * Tiêu thụ tối đa 1 batch `pending` từ `outbox_events` dùng `FOR UPDATE SKIP LOCKED`
   * để đảm bảo nhiều worker chạy song song không xử lý trùng sự kiện.
   */
  async pollAndPublishBatch(): Promise<DispatchBatchStats> {
    const stats: DispatchBatchStats = {
      claimed: 0,
      published: 0,
      retried: 0,
      failed: 0,
    };

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');

      const res = await client.query<OutboxRow>(
        `SELECT id::text AS id,
                workspace_id::text AS workspace_id,
                aggregate_type,
                aggregate_id::text AS aggregate_id,
                event_type,
                actor_id::text AS actor_id,
                payload,
                attempts,
                created_at
         FROM outbox_events
         WHERE status = 'pending'
           AND available_at <= NOW()
         ORDER BY id ASC
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        [this.batchSize],
      );

      stats.claimed = res.rows.length;

      for (const row of res.rows) {
        const record: OutboxRecord = {
          id: row.id,
          workspaceId: row.workspace_id,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          eventType: row.event_type,
          actorId: row.actor_id,
          payload: normalizePayload(row.payload),
          attempts: Number(row.attempts),
          createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
        };

        try {
          const projectIds = await resolveProjectIdsForOutboxEvent(this.pool, record);
          const envelope: RealtimeEventEnvelope = {
            type: 'workgraph.event',
            eventId: record.id,
            eventType: record.eventType,
            workspaceId: record.workspaceId,
            projectIds,
            aggregateType: record.aggregateType,
            aggregateId: record.aggregateId,
            actorId: record.actorId,
            payload: record.payload,
            occurredAt: record.createdAt.toISOString(),
          };

          await this.eventBus.publish(envelope);

          await client.query(
            `UPDATE outbox_events
             SET status = 'published',
                 published_at = NOW(),
                 last_error = NULL
             WHERE id = $1`,
            [record.id],
          );
          stats.published += 1;
        } catch (err) {
          const nextAttempts = record.attempts + 1;
          const errorText = err instanceof Error ? `${err.name}: ${err.message}` : String(err);

          if (nextAttempts >= this.maxAttempts) {
            await client.query(
              `UPDATE outbox_events
               SET status = 'failed',
                   attempts = $2,
                   last_error = $3
               WHERE id = $1`,
              [record.id, nextAttempts, errorText.slice(0, 1000)],
            );
            stats.failed += 1;
          } else {
            const backoffSeconds = Math.min(300, 2 ** nextAttempts);
            await client.query(
              `UPDATE outbox_events
               SET attempts = $2,
                   last_error = $3,
                   available_at = NOW() + make_interval(secs => $4)
               WHERE id = $1`,
              [record.id, nextAttempts, errorText.slice(0, 1000), backoffSeconds],
            );
            stats.retried += 1;
          }
        }
      }

      await client.query('COMMIT');
      return stats;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async drainAll(): Promise<number> {
    let totalPublished = 0;
    while (true) {
      const stats = await this.pollAndPublishBatch();
      totalPublished += stats.published;
      if (stats.claimed < this.batchSize) {
        break;
      }
    }
    return totalPublished;
  }

  private async triggerDrain(): Promise<void> {
    if (!this.running) return;
    if (this.draining) {
      this.drainAgain = true;
      return;
    }

    this.draining = true;
    try {
      do {
        this.drainAgain = false;
        await this.drainAll();
      } while (this.drainAgain && this.running);
    } catch (err) {
      this.onError(err);
    } finally {
      this.draining = false;
    }
  }

  private async setupListener(): Promise<void> {
    if (!this.running) return;
    const poolOpts = (this.pool as unknown as { options?: PoolConfig }).options ?? {};
    const cfg: PoolConfig = {
      host: this.listenConfig?.host ?? poolOpts.host ?? '127.0.0.1',
      port: this.listenConfig?.port ?? poolOpts.port ?? 5432,
      database: this.listenConfig?.database ?? poolOpts.database ?? 'ninespace_v2',
      user: this.listenConfig?.user ?? poolOpts.user ?? 'postgres',
      password: this.listenConfig?.password ?? poolOpts.password ?? 'postgres',
    };

    const client = new Client(cfg);
    client.on('error', (err) => {
      this.onError(err);
      this.scheduleReconnect();
    });
    client.on('end', () => {
      if (this.running && this.listenClient === client) {
        this.scheduleReconnect();
      }
    });
    client.on('notification', (msg) => {
      if (msg.channel === this.channel) {
        void this.triggerDrain();
      }
    });

    await client.connect();
    await client.query(`LISTEN ${this.channel}`);
    this.listenClient = client;
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) return;
    const oldClient = this.listenClient;
    this.listenClient = null;
    if (oldClient) {
      void oldClient.end().catch(() => undefined);
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.running) return;
      void this.setupListener()
        .then(() => this.triggerDrain())
        .catch((err) => {
          this.onError(err);
          this.scheduleReconnect();
        });
    }, 1500);
    this.reconnectTimer.unref?.();
  }
}
