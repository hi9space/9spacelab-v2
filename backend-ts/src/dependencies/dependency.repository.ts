import type { DbClient } from '../common/outbox.js';
import type { DagEdge, ShiftedTaskDate, TaskNodeDates } from './kahn-shift.js';

export const MAX_DAG_TRAVERSAL_DEPTH = 100;

export class DependencyRepository {
  /**
   * Khóa ở cấp workspace trong ACID transaction bằng PostgreSQL Advisory Lock
   * nhằm chặn race condition thêm song song A -> B và B -> A dưới READ COMMITTED.
   */
  async acquireWorkspaceDagLock(tx: DbClient, workspaceId: string): Promise<void> {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1 || ':dag'))`, [workspaceId]);
  }

  async verifyTasksExistInWorkspace(
    tx: DbClient,
    workspaceId: string,
    taskIds: readonly string[],
  ): Promise<Set<string>> {
    const res = await tx.query<{ id: string }>(
      `SELECT id::text AS id
       FROM tasks
       WHERE workspace_id = $1
         AND id = ANY($2::bigint[])
         AND deleted_at IS NULL`,
      [workspaceId, taskIds],
    );
    return new Set(res.rows.map((r) => r.id));
  }

  async dependencyExists(
    tx: DbClient,
    workspaceId: string,
    blockingTaskId: string,
    blockedTaskId: string,
  ): Promise<string | null> {
    const res = await tx.query<{ id: string }>(
      `SELECT id::text AS id
       FROM task_dependencies
       WHERE workspace_id = $1
         AND blocking_task_id = $2
         AND blocked_task_id = $3`,
      [workspaceId, blockingTaskId, blockedTaskId],
    );
    return res.rows[0]?.id ?? null;
  }

  /**
   * Dùng `WITH RECURSIVE` xuất phát từ `blockedTaskId`, duyệt theo chiều mũi tên
   * `blocking_task_id -> blocked_task_id` (giới hạn `depth <= 100`) để tìm đường đi tới `blockingTaskId`.
   * Nếu tồn tại đường đi, việc thêm `blockingTaskId -> blockedTaskId` sẽ tạo vòng lặp.
   */
  async findCyclePath(
    tx: DbClient,
    workspaceId: string,
    blockingTaskId: string,
    blockedTaskId: string,
  ): Promise<string[] | null> {
    const res = await tx.query<{ path: string[] }>(
      `WITH RECURSIVE reach AS (
         SELECT
           td.blocking_task_id,
           td.blocked_task_id,
           1 AS depth,
           ARRAY[td.blocking_task_id, td.blocked_task_id]::bigint[] AS path
         FROM task_dependencies td
         JOIN tasks t ON t.id = td.blocked_task_id AND t.deleted_at IS NULL
         WHERE td.workspace_id = $1
           AND td.blocking_task_id = $2::bigint
         UNION ALL
         SELECT
           td.blocking_task_id,
           td.blocked_task_id,
           r.depth + 1 AS depth,
           r.path || td.blocked_task_id
         FROM task_dependencies td
         JOIN reach r ON td.blocking_task_id = r.blocked_task_id
         JOIN tasks t ON t.id = td.blocked_task_id AND t.deleted_at IS NULL
         WHERE td.workspace_id = $1
           AND r.depth < $4
           AND NOT (td.blocked_task_id = ANY(r.path))
       )
       SELECT ARRAY(SELECT x::text FROM unnest(path) AS x) AS path
       FROM reach
       WHERE blocked_task_id = $3::bigint
       ORDER BY depth ASC
       LIMIT 1`,
      [workspaceId, blockedTaskId, blockingTaskId, MAX_DAG_TRAVERSAL_DEPTH],
    );

    const row = res.rows[0];
    if (!row) return null;

    // Trả về chu trình khép kín bắt đầu và kết thúc tại blockingTaskId: [blocking, blocked, ..., blocking]
    return [blockingTaskId, ...row.path];
  }

  async insertDependency(
    tx: DbClient,
    params: {
      workspaceId: string;
      blockingTaskId: string;
      blockedTaskId: string;
      actorId: string | number | null;
    },
  ): Promise<string> {
    const res = await tx.query<{ id: string }>(
      `INSERT INTO task_dependencies (workspace_id, blocking_task_id, blocked_task_id, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id::text AS id`,
      [params.workspaceId, params.blockingTaskId, params.blockedTaskId, params.actorId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('Failed to insert task dependency');
    }
    return row.id;
  }

  async deleteDependency(
    tx: DbClient,
    workspaceId: string,
    blockingTaskId: string,
    blockedTaskId: string,
  ): Promise<string | null> {
    const res = await tx.query<{ id: string }>(
      `DELETE FROM task_dependencies
       WHERE workspace_id = $1
         AND blocking_task_id = $2
         AND blocked_task_id = $3
       RETURNING id::text AS id`,
      [workspaceId, blockingTaskId, blockedTaskId],
    );
    return res.rows[0]?.id ?? null;
  }

  /**
   * Truy vấn toàn bộ subgraph downstream reachable từ `rootTaskId`, khóa các bản ghi `tasks`
   * theo `id ASC` (`FOR UPDATE`) và lấy toàn bộ cạnh cảm sinh trong subgraph đó.
   */
  async getDownstreamSubgraphLocked(
    tx: DbClient,
    workspaceId: string,
    rootTaskId: string,
  ): Promise<{ nodes: Map<string, TaskNodeDates>; edges: DagEdge[] }> {
    const reachableRes = await tx.query<{ task_id: string }>(
      `WITH RECURSIVE downstream AS (
         SELECT $2::bigint AS task_id, 0 AS depth, ARRAY[$2::bigint]::bigint[] AS visited
         UNION ALL
         SELECT
           td.blocked_task_id AS task_id,
           d.depth + 1 AS depth,
           d.visited || td.blocked_task_id
         FROM task_dependencies td
         JOIN downstream d ON td.blocking_task_id = d.task_id
         JOIN tasks t ON t.id = td.blocked_task_id AND t.deleted_at IS NULL
         WHERE td.workspace_id = $1
           AND d.depth < $3
           AND NOT (td.blocked_task_id = ANY(d.visited))
       )
       SELECT DISTINCT task_id::text AS task_id
       FROM downstream`,
      [workspaceId, rootTaskId, MAX_DAG_TRAVERSAL_DEPTH],
    );

    const taskIds = reachableRes.rows.map((r) => r.task_id);
    if (taskIds.length === 0) {
      return { nodes: new Map(), edges: [] };
    }

    const tasksRes = await tx.query<{
      id: string;
      start_at: Date | null;
      due_at: Date | null;
    }>(
      `SELECT id::text AS id, start_at, due_at
       FROM tasks
       WHERE workspace_id = $1
         AND id = ANY($2::bigint[])
         AND deleted_at IS NULL
       ORDER BY id ASC
       FOR UPDATE`,
      [workspaceId, taskIds],
    );

    const nodes = new Map<string, TaskNodeDates>();
    for (const row of tasksRes.rows) {
      nodes.set(row.id, {
        id: row.id,
        startAt: row.start_at ? new Date(row.start_at) : null,
        dueAt: row.due_at ? new Date(row.due_at) : null,
      });
    }

    const activeIds = Array.from(nodes.keys());
    const edgesRes = await tx.query<{
      blocking_task_id: string;
      blocked_task_id: string;
    }>(
      `SELECT blocking_task_id::text AS blocking_task_id,
              blocked_task_id::text AS blocked_task_id
       FROM task_dependencies
       WHERE workspace_id = $1
         AND blocking_task_id = ANY($2::bigint[])
         AND blocked_task_id = ANY($2::bigint[])`,
      [workspaceId, activeIds],
    );

    const edges: DagEdge[] = edgesRes.rows.map((r) => ({
      blockingTaskId: r.blocking_task_id,
      blockedTaskId: r.blocked_task_id,
    }));

    return { nodes, edges };
  }

  async batchUpdateTaskDates(
    tx: DbClient,
    workspaceId: string,
    updates: readonly ShiftedTaskDate[],
  ): Promise<void> {
    if (updates.length === 0) return;

    const ids = updates.map((u) => u.taskId);
    const startAts = updates.map((u) => (u.newStartAt ? u.newStartAt.toISOString() : null));
    const dueAts = updates.map((u) => (u.newDueAt ? u.newDueAt.toISOString() : null));

    await tx.query(
      `UPDATE tasks AS t
       SET start_at = v.start_at,
           due_at = v.due_at,
           updated_at = NOW()
       FROM unnest($1::bigint[], $2::timestamptz[], $3::timestamptz[]) AS v(id, start_at, due_at)
       WHERE t.workspace_id = $4
         AND t.id = v.id`,
      [ids, startAts, dueAts, workspaceId],
    );
  }
}
