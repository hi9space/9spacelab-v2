import type { QueryResult, QueryResultRow } from 'pg';

export interface DbClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
}

export interface TransactionRunner {
  withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
}

export interface OutboxEventInput {
  workspaceId: string | number;
  aggregateType: string;
  aggregateId: string | number;
  eventType: string;
  actorId: string | number | null;
  payload: Record<string, unknown>;
}

/**
 * Ghi sự kiện nghiệp vụ vào bảng `outbox_events` trong cùng ACID transaction hiện tại.
 */
export async function appendOutboxEvent(
  tx: DbClient,
  event: OutboxEventInput,
): Promise<string> {
  const result = await tx.query<{ id: string }>(
    `INSERT INTO outbox_events (
       workspace_id, aggregate_type, aggregate_id, event_type, actor_id, payload
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id::text AS id`,
    [
      event.workspaceId,
      event.aggregateType,
      event.aggregateId,
      event.eventType,
      event.actorId,
      JSON.stringify(event.payload),
    ],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error('Failed to insert outbox event');
  }
  return row.id;
}
