import type { Pool } from 'pg';
import type { OutboxRecord } from './types.js';

function asIdList(raw: unknown): string[] {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const s = String(raw).trim();
    return /^\d+$/.test(s) ? [s] : [];
  }
  return [];
}

/**
 * Xác định danh sách `projectId` chịu ảnh hưởng từ một sự kiện Outbox để route đúng room realtime.
 */
export async function resolveProjectIdsForOutboxEvent(
  pool: Pool,
  record: Pick<OutboxRecord, 'workspaceId' | 'eventType' | 'payload'>,
): Promise<string[]> {
  const { workspaceId, payload } = record;
  const directProjectIds = asIdList(payload.projectId);
  if (directProjectIds.length > 0) {
    return directProjectIds;
  }

  if (Array.isArray(payload.projectIds)) {
    const fromArray = Array.from(
      new Set(payload.projectIds.flatMap((item) => asIdList(item))),
    );
    if (fromArray.length > 0) {
      return fromArray;
    }
  }

  const taskIds = new Set<string>();
  for (const id of asIdList(payload.taskId)) taskIds.add(id);
  for (const id of asIdList(payload.blockingTaskId)) taskIds.add(id);
  for (const id of asIdList(payload.blockedTaskId)) taskIds.add(id);
  for (const id of asIdList(payload.rootTaskId)) taskIds.add(id);

  if (Array.isArray(payload.shiftedTasks)) {
    for (const item of payload.shiftedTasks) {
      if (item && typeof item === 'object' && 'taskId' in item) {
        for (const id of asIdList((item as { taskId?: unknown }).taskId)) {
          taskIds.add(id);
        }
      }
    }
  }

  if (taskIds.size === 0) {
    return [];
  }

  const res = await pool.query<{ project_id: string }>(
    `SELECT DISTINCT project_id::text AS project_id
     FROM (
       SELECT pt.project_id
       FROM project_tasks pt
       WHERE pt.workspace_id = $1 AND pt.task_id = ANY($2::bigint[])
       UNION
       SELECT t.primary_project_id AS project_id
       FROM tasks t
       WHERE t.workspace_id = $1
         AND t.id = ANY($2::bigint[])
         AND t.primary_project_id IS NOT NULL
     ) AS affected
     ORDER BY project_id ASC`,
    [workspaceId, Array.from(taskIds)],
  );

  return res.rows.map((r) => r.project_id);
}
