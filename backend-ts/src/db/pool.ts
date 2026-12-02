import { Pool, type PoolConfig } from 'pg';
import type { DbClient, TransactionRunner } from '../common/outbox.js';

export function createPgPool(config?: PoolConfig): Pool {
  return new Pool({
    host: config?.host ?? process.env.PG_HOST ?? '127.0.0.1',
    port: config?.port ?? Number(process.env.PG_PORT ?? 5432),
    database: config?.database ?? process.env.PG_DATABASE ?? 'ninespace_v2',
    user: config?.user ?? process.env.PG_USER ?? 'postgres',
    password: config?.password ?? process.env.PG_PASSWORD ?? 'postgres',
    max: config?.max ?? 20,
    idleTimeoutMillis: config?.idleTimeoutMillis ?? 30000,
    connectionTimeoutMillis: config?.connectionTimeoutMillis ?? 5000,
  });
}

/**
 * Chạy callback trong 1 ACID transaction (READ COMMITTED) và đảm bảo giải phóng connection.
 */
export class PgTransactionRunner implements TransactionRunner {
  constructor(private readonly pool: Pool) {}

  async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
