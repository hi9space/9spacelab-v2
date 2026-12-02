export interface OutboxRecord {
  id: string;
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  actorId: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  createdAt: Date;
}

export interface RealtimeEventEnvelope {
  type: 'workgraph.event';
  eventId: string;
  eventType: string;
  workspaceId: string;
  projectIds: string[];
  aggregateType: string;
  aggregateId: string;
  actorId: string | null;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export interface EventBusAdapter {
  publish(event: RealtimeEventEnvelope): Promise<void> | void;
}
