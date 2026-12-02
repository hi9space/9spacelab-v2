import { ConflictError, NotFoundError, ValidationError } from '../common/errors.js';
import { appendOutboxEvent, type DbClient, type TransactionRunner } from '../common/outbox.js';
import {
  generateBalancedRanks,
  generateRankBetween,
  MAX_RANK_LENGTH,
  RankCollisionError,
} from './lexorank.js';

export interface MoveTaskInProjectInput {
  workspaceId: string | number;
  projectId: string | number;
  taskId: string | number;
  targetSectionId: string | number;
  prevTaskId: string | number | null;
  nextTaskId: string | number | null;
  actorId: string | number | null;
}

export interface MoveTaskInProjectResult {
  projectId: string;
  taskId: string;
  sectionId: string;
  rank: string;
  rebalanced: boolean;
  eventType: 'task.moved' | 'task.section_changed';
}

export interface CreateTaskInProjectInput {
  workspaceId: string | number;
  projectId: string | number;
  sectionId?: string | number | null;
  title: string;
  description?: string | null;
  priority?: string;
  assigneeId?: string | number | null;
  startAt?: string | null;
  dueAt?: string | null;
  actorId: string | number;
}

export interface CreateTaskInProjectResult {
  projectId: string;
  sectionId: string;
  taskId: string;
  title: string;
  status: string;
  priority: string;
  rank: string;
  startAt: string | null;
  dueAt: string | null;
}

export interface SectionDto {
  id: string;
  projectId: string;
  name: string;
  rank: string;
  isDone: boolean;
}

export interface CreateSectionInput {
  workspaceId: string | number;
  projectId: string | number;
  name: string;
  isDone?: boolean;
  actorId: string | number;
}

export interface RenameSectionInput {
  workspaceId: string | number;
  projectId: string | number;
  sectionId: string | number;
  name?: string;
  isDone?: boolean;
  actorId: string | number;
}

export interface MoveSectionInput {
  workspaceId: string | number;
  projectId: string | number;
  sectionId: string | number;
  prevSectionId: string | number | null;
  nextSectionId: string | number | null;
  actorId: string | number;
}

export interface UpdateTaskDetailsInput {
  workspaceId: string | number;
  taskId: string | number;
  title?: string;
  description?: string | null;
  priority?: string;
  assigneeId?: string | number | null;
  actorId: string | number;
}

export interface UpdateTaskDetailsResult {
  taskId: string;
  title: string;
  description: string | null;
  priority: string;
  assigneeId: string | null;
  projectIds: string[];
}

export interface SoftDeleteTaskInput {
  workspaceId: string | number;
  taskId: string | number;
  actorId: string | number;
}

interface ProjectTaskRow {
  id: string;
  section_id: string;
  task_id: string;
  rank: string;
}

export class OrderingService {
  constructor(private readonly txRunner: TransactionRunner) {}

  /**
   * Di chuyển task trong project với độ phức tạp O(1) — chỉ cập nhật đúng 1 dòng trong `project_tasks`.
   * Tự động khóa phạm vi `(project_id, section_id)` và rebalance nếu va chạm rank hoặc độ dài > 32.
   */
  async moveTaskInProject(input: MoveTaskInProjectInput): Promise<MoveTaskInProjectResult> {
    const workspaceId = String(input.workspaceId);
    const projectId = String(input.projectId);
    const taskId = String(input.taskId);
    const targetSectionId = String(input.targetSectionId);
    const prevTaskId = input.prevTaskId !== null ? String(input.prevTaskId) : null;
    const nextTaskId = input.nextTaskId !== null ? String(input.nextTaskId) : null;

    if (prevTaskId === taskId || nextTaskId === taskId) {
      throw new ValidationError('prevTaskId and nextTaskId must not equal taskId.');
    }
    if (prevTaskId !== null && prevTaskId === nextTaskId) {
      throw new ValidationError('prevTaskId and nextTaskId must be distinct.');
    }

    return this.txRunner.withTransaction(async (tx) => {
      // 1. Validate target section thuộc project & workspace
      // Nếu chèn ở biên (đầu/cuối/section rỗng), khóa dòng section để tránh 2 request song song sinh cùng rank biên
      const lockSectionClause = prevTaskId === null || nextTaskId === null ? 'FOR UPDATE' : '';
      const secRes = await tx.query<{ id: string }>(
        `SELECT id::text AS id
         FROM sections
         WHERE id = $1 AND workspace_id = $2 AND project_id = $3
         ${lockSectionClause}`,
        [targetSectionId, workspaceId, projectId],
      );
      if (!secRes.rows[0]) {
        throw new NotFoundError(`Target section ${targetSectionId} not found in project ${projectId}.`);
      }

      // 2. Lock các dòng project_tasks liên quan (taskId, prevTaskId, nextTaskId) theo task_id ASC để tránh deadlock
      const lockTaskIds = Array.from(
        new Set([taskId, ...(prevTaskId ? [prevTaskId] : []), ...(nextTaskId ? [nextTaskId] : [])]),
      ).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));

      const lockedRes = await tx.query<ProjectTaskRow>(
        `SELECT pt.id::text AS id,
                pt.section_id::text AS section_id,
                pt.task_id::text AS task_id,
                pt.rank
         FROM project_tasks pt
         JOIN tasks t ON t.id = pt.task_id AND t.deleted_at IS NULL
         WHERE pt.workspace_id = $1
           AND pt.project_id = $2
           AND pt.task_id = ANY($3::bigint[])
         ORDER BY pt.task_id ASC
         FOR UPDATE OF pt`,
        [workspaceId, projectId, lockTaskIds],
      );

      const byTaskId = new Map(lockedRes.rows.map((row) => [row.task_id, row]));
      const movingRow = byTaskId.get(taskId);
      if (!movingRow) {
        throw new NotFoundError(`Task ${taskId} is not assigned to project ${projectId}.`);
      }

      const prevRow = prevTaskId ? byTaskId.get(prevTaskId) : undefined;
      if (prevTaskId !== null && (!prevRow || prevRow.section_id !== targetSectionId)) {
        throw new ConflictError(
          'Previous neighbor task moved or no longer belongs to target section. Please refresh.',
          'STALE_ORDER_POSITION',
          { action: 'REFRESH_REQUIRED' },
        );
      }

      const nextRow = nextTaskId ? byTaskId.get(nextTaskId) : undefined;
      if (nextTaskId !== null && (!nextRow || nextRow.section_id !== targetSectionId)) {
        throw new ConflictError(
          'Next neighbor task moved or no longer belongs to target section. Please refresh.',
          'STALE_ORDER_POSITION',
          { action: 'REFRESH_REQUIRED' },
        );
      }

      let prevRank = prevRow ? prevRow.rank : null;
      let nextRank = nextRow ? nextRow.rank : null;
      let rebalanced = false;
      let newRank = await this.computeNonConflictingRank(
        tx,
        workspaceId,
        projectId,
        targetSectionId,
        taskId,
        prevRank,
        nextRank,
      );

      if (newRank === null || newRank.length > MAX_RANK_LENGTH) {
        await this.rebalanceSectionRanks(tx, projectId, targetSectionId);
        rebalanced = true;

        // Đọc lại rank mới của prev & next sau khi rebalance
        if (prevTaskId !== null || nextTaskId !== null) {
          const refreshed = await tx.query<{ task_id: string; rank: string }>(
            `SELECT task_id::text AS task_id, rank
             FROM project_tasks
             WHERE project_id = $1
               AND section_id = $2
               AND task_id = ANY($3::bigint[])`,
            [projectId, targetSectionId, [prevTaskId, nextTaskId].filter(Boolean)],
          );
          const refreshedMap = new Map(refreshed.rows.map((r) => [r.task_id, r.rank]));
          prevRank = prevTaskId ? (refreshedMap.get(prevTaskId) ?? null) : null;
          nextRank = nextTaskId ? (refreshedMap.get(nextTaskId) ?? null) : null;
        }

        const resolvedAfterRebalance = await this.computeNonConflictingRank(
          tx,
          workspaceId,
          projectId,
          targetSectionId,
          taskId,
          prevRank,
          nextRank,
        );
        if (!resolvedAfterRebalance) {
          throw new ConflictError(
            'Unable to compute non-conflicting rank after rebalance. Please refresh and retry.',
            'STALE_ORDER_POSITION',
            { action: 'REFRESH_REQUIRED' },
          );
        }
        newRank = resolvedAfterRebalance;
      }

      // 3. Cập nhật duy nhất 1 dòng trong bảng project_tasks
      await tx.query(
        `UPDATE project_tasks
         SET section_id = $1,
             rank = $2,
             updated_at = NOW()
         WHERE workspace_id = $3
           AND project_id = $4
           AND task_id = $5`,
        [targetSectionId, newRank, workspaceId, projectId, taskId],
      );

      // 4. Ghi sự kiện Outbox trong cùng ACID transaction
      const eventType: 'task.moved' | 'task.section_changed' =
        movingRow.section_id === targetSectionId ? 'task.moved' : 'task.section_changed';

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'project_task',
        aggregateId: movingRow.id,
        eventType,
        actorId: input.actorId,
        payload: {
          workspaceId,
          projectId,
          taskId,
          fromSectionId: movingRow.section_id,
          toSectionId: targetSectionId,
          prevTaskId,
          nextTaskId,
          rank: newRank,
          rebalanced,
        },
      });

      return {
        projectId,
        taskId,
        sectionId: targetSectionId,
        rank: newRank,
        rebalanced,
        eventType,
      };
    });
  }

  /**
   * Khóa phạm vi `(project_id, section_id)` bằng `SELECT ... FOR UPDATE`
   * và gán lại dãy rank giãn cách đều nhau cho toàn bộ task trong section.
   */
  async rebalanceSectionRanks(
    tx: DbClient,
    projectId: string | number,
    sectionId: string | number,
  ): Promise<number> {
    // Khóa section row để tuần tự hóa thao tác rebalance cùng section
    await tx.query(
      `SELECT id FROM sections WHERE id = $1 AND project_id = $2 FOR UPDATE`,
      [sectionId, projectId],
    );

    const rowsRes = await tx.query<{ id: string }>(
      `SELECT id::text AS id
       FROM project_tasks
       WHERE project_id = $1 AND section_id = $2
       ORDER BY rank COLLATE "C" ASC, id ASC
       FOR UPDATE`,
      [projectId, sectionId],
    );

    const rows = rowsRes.rows;
    if (rows.length === 0) return 0;

    const balancedRanks = generateBalancedRanks(rows.length);
    const ids = rows.map((r) => r.id);

    await tx.query(
      `UPDATE project_tasks AS pt
       SET rank = v.new_rank,
           updated_at = NOW()
       FROM unnest($1::bigint[], $2::text[]) AS v(id, new_rank)
       WHERE pt.id = v.id`,
      [ids, balancedRanks],
    );

    return rows.length;
  }

  /**
   * Tính rank mới nằm trong `(prevRank, nextRank)` và đảm bảo không trùng với bất kỳ task nào
   * vừa được chèn đồng thời vào cùng khe. Trả về `null` nếu va chạm cần rebalance section.
   */
  private async computeNonConflictingRank(
    tx: DbClient,
    workspaceId: string,
    projectId: string,
    targetSectionId: string,
    taskId: string,
    prevRank: string | null,
    nextRank: string | null,
  ): Promise<string | null> {
    let candidate: string;
    try {
      candidate = generateRankBetween(prevRank, nextRank);
    } catch (err) {
      if (err instanceof RankCollisionError) return null;
      throw err;
    }

    const existsRes = await tx.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1
         FROM project_tasks
         WHERE workspace_id = $1
           AND project_id = $2
           AND section_id = $3
           AND rank = $4 COLLATE "C"
           AND task_id <> $5
       ) AS exists`,
      [workspaceId, projectId, targetSectionId, candidate, taskId],
    );

    if (!existsRes.rows[0]?.exists) {
      return candidate;
    }

    // Nếu `candidate` đã bị một request đồng thời khác chiếm, thu hẹp upper bound về phần tử đầu tiên sau prevRank
    const firstInGap = (
      await tx.query<{ rank: string }>(
        `SELECT rank
         FROM project_tasks
         WHERE workspace_id = $1
           AND project_id = $2
           AND section_id = $3
           AND task_id <> $4
           AND ($5::varchar IS NULL OR rank > $5 COLLATE "C")
           AND ($6::varchar IS NULL OR rank < $6 COLLATE "C")
         ORDER BY rank COLLATE "C" ASC
         LIMIT 1`,
        [workspaceId, projectId, targetSectionId, taskId, prevRank, nextRank],
      )
    ).rows[0];

    try {
      return generateRankBetween(prevRank, firstInGap ? firstInGap.rank : nextRank);
    } catch (err) {
      if (err instanceof RankCollisionError) return null;
      throw err;
    }
  }

  /**
   * Tạo mới task vào cuối section trong project (hoặc section đầu tiên nếu không truyền `sectionId`),
   * tự động sinh Lexorank cuối cột và ghi sự kiện `task.created` vào Outbox.
   */
  async createTaskInProject(input: CreateTaskInProjectInput): Promise<CreateTaskInProjectResult> {
    return this.txRunner.withTransaction((tx) => this.createTaskInProjectWithTx(tx, input));
  }

  /**
   * Phiên bản `createTaskInProject` chạy trong transaction có sẵn (dùng cho PlanTask approve ACID).
   */
  async createTaskInProjectWithTx(
    tx: DbClient,
    input: CreateTaskInProjectInput,
  ): Promise<CreateTaskInProjectResult> {
    const workspaceId = String(input.workspaceId);
    const projectId = String(input.projectId);
    const actorId = String(input.actorId);
    const title = input.title.trim();
    const description = input.description ?? null;
    const priority = input.priority ?? 'Medium';
    const assigneeId =
      input.assigneeId !== undefined
        ? input.assigneeId !== null
          ? String(input.assigneeId)
          : null
        : actorId;
    const startAt = input.startAt ?? null;
    const dueAt = input.dueAt ?? null;

    if (!title) {
      throw new ValidationError('Tiêu đề task không được để trống.');
    }

    const secRes = input.sectionId
      ? await tx.query<{ id: string; name: string }>(
          `SELECT id::text AS id, name
           FROM sections
           WHERE id = $1 AND project_id = $2 AND workspace_id = $3
           FOR UPDATE`,
          [String(input.sectionId), projectId, workspaceId],
        )
      : await tx.query<{ id: string; name: string }>(
          `SELECT id::text AS id, name
           FROM sections
           WHERE project_id = $1 AND workspace_id = $2
           ORDER BY rank COLLATE "C" ASC, id ASC
           LIMIT 1
           FOR UPDATE`,
          [projectId, workspaceId],
        );

    const section = secRes.rows[0];
    if (!section) {
      throw new NotFoundError(`Section not found in project ${projectId}.`);
    }

    const lastRes = await tx.query<{ rank: string }>(
      `SELECT rank
       FROM project_tasks
       WHERE workspace_id = $1 AND project_id = $2 AND section_id = $3
       ORDER BY rank COLLATE "C" DESC, id DESC
       LIMIT 1`,
      [workspaceId, projectId, section.id],
    );

    let lastRank = lastRes.rows[0]?.rank ?? null;
    let rank = generateRankBetween(lastRank, null);

    if (rank.length > MAX_RANK_LENGTH) {
      await this.rebalanceSectionRanks(tx, projectId, section.id);
      const refreshed = await tx.query<{ rank: string }>(
        `SELECT rank
         FROM project_tasks
         WHERE workspace_id = $1 AND project_id = $2 AND section_id = $3
         ORDER BY rank COLLATE "C" DESC, id DESC
         LIMIT 1`,
        [workspaceId, projectId, section.id],
      );
      lastRank = refreshed.rows[0]?.rank ?? null;
      rank = generateRankBetween(lastRank, null);
    }

    const taskRes = await tx.query<{
      id: string;
      start_at: Date | null;
      due_at: Date | null;
    }>(
      `INSERT INTO tasks (
         workspace_id, title, description, status, priority, project_id, primary_project_id,
         creator_id, assignee_id, start_at, due_at, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, NOW(), NOW())
       RETURNING id::text AS id, start_at, due_at`,
      [workspaceId, title, description, section.name, priority, projectId, actorId, assigneeId, startAt, dueAt],
    );
    const created = taskRes.rows[0]!;

    await tx.query(
      `INSERT INTO project_tasks (
         workspace_id, project_id, section_id, task_id, rank, is_primary, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), NOW())`,
      [workspaceId, projectId, section.id, created.id, rank],
    );

    await appendOutboxEvent(tx, {
      workspaceId,
      aggregateType: 'task',
      aggregateId: created.id,
      eventType: 'task.created',
      actorId,
      payload: {
        workspaceId,
        projectId,
        sectionId: section.id,
        taskId: created.id,
        title,
        rank,
      },
    });

    return {
      projectId,
      sectionId: section.id,
      taskId: created.id,
      title,
      status: section.name,
      priority,
      rank,
      startAt: created.start_at?.toISOString() ?? null,
      dueAt: created.due_at?.toISOString() ?? null,
    };
  }

  /**
   * Tạo cột (section) mới ở cuối dự án với Lexorank COLLATE "C".
   */
  async createSectionInProject(input: CreateSectionInput): Promise<SectionDto> {
    const workspaceId = String(input.workspaceId);
    const projectId = String(input.projectId);
    const name = input.name.trim();
    const isDone = input.isDone ?? false;
    const actorId = String(input.actorId);

    if (!name) {
      throw new ValidationError('Tên cột không được để trống.');
    }

    return this.txRunner.withTransaction(async (tx) => {
      const projRes = await tx.query<{ id: string }>(
        `SELECT id::text AS id FROM projects WHERE id = $1 AND workspace_id = $2 FOR UPDATE`,
        [projectId, workspaceId],
      );
      if (!projRes.rows[0]) {
        throw new NotFoundError(`Project ${projectId} not found.`);
      }

      const dupCheck = await tx.query<{ exists: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM sections WHERE project_id = $1 AND name = $2
         ) AS exists`,
        [projectId, name],
      );
      if (dupCheck.rows[0]?.exists) {
        throw new ConflictError(`Cột "${name}" đã tồn tại trong dự án.`, 'SECTION_NAME_EXISTS');
      }

      const lastRes = await tx.query<{ rank: string }>(
        `SELECT rank FROM sections
         WHERE workspace_id = $1 AND project_id = $2
         ORDER BY rank COLLATE "C" DESC, id DESC
         LIMIT 1`,
        [workspaceId, projectId],
      );

      let lastRank = lastRes.rows[0]?.rank ?? null;
      let rank = generateRankBetween(lastRank, null);
      if (rank.length > MAX_RANK_LENGTH) {
        await this.rebalanceProjectSections(tx, workspaceId, projectId);
        const refreshed = await tx.query<{ rank: string }>(
          `SELECT rank FROM sections
           WHERE workspace_id = $1 AND project_id = $2
           ORDER BY rank COLLATE "C" DESC, id DESC
           LIMIT 1`,
          [workspaceId, projectId],
        );
        lastRank = refreshed.rows[0]?.rank ?? null;
        rank = generateRankBetween(lastRank, null);
      }

      const ins = await tx.query<{ id: string }>(
        `INSERT INTO sections (workspace_id, project_id, name, rank, is_done, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
         RETURNING id::text AS id`,
        [workspaceId, projectId, name, rank, isDone],
      );
      const sectionId = ins.rows[0]!.id;

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'section',
        aggregateId: sectionId,
        eventType: 'section.created',
        actorId,
        payload: { workspaceId, projectId, sectionId, name, rank, isDone },
      });

      return { id: sectionId, projectId, name, rank, isDone };
    });
  }

  /**
   * Đổi tên / trạng thái hoàn thành của cột và đồng bộ `tasks.status` cho các task gốc thuộc cột đó.
   */
  async renameSectionInProject(input: RenameSectionInput): Promise<SectionDto> {
    const workspaceId = String(input.workspaceId);
    const projectId = String(input.projectId);
    const sectionId = String(input.sectionId);
    const actorId = String(input.actorId);
    const nextName = input.name !== undefined ? input.name.trim() : undefined;

    if (nextName !== undefined && !nextName) {
      throw new ValidationError('Tên cột không được để trống.');
    }
    if (nextName === undefined && input.isDone === undefined) {
      throw new ValidationError('Cần cung cấp name hoặc isDone để cập nhật cột.');
    }

    return this.txRunner.withTransaction(async (tx) => {
      const secRes = await tx.query<{
        id: string;
        name: string;
        rank: string;
        is_done: boolean;
      }>(
        `SELECT id::text AS id, name, rank, is_done
         FROM sections
         WHERE id = $1 AND project_id = $2 AND workspace_id = $3
         FOR UPDATE`,
        [sectionId, projectId, workspaceId],
      );
      const current = secRes.rows[0];
      if (!current) {
        throw new NotFoundError(`Section ${sectionId} not found in project ${projectId}.`);
      }

      const finalName = nextName ?? current.name;
      const finalIsDone = input.isDone ?? current.is_done;

      if (finalName !== current.name) {
        const dup = await tx.query<{ exists: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM sections WHERE project_id = $1 AND name = $2 AND id <> $3
           ) AS exists`,
          [projectId, finalName, sectionId],
        );
        if (dup.rows[0]?.exists) {
          throw new ConflictError(`Cột "${finalName}" đã tồn tại trong dự án.`, 'SECTION_NAME_EXISTS');
        }
      }

      await tx.query(
        `UPDATE sections
         SET name = $1, is_done = $2, updated_at = NOW()
         WHERE id = $3`,
        [finalName, finalIsDone, sectionId],
      );

      if (finalName !== current.name) {
        await tx.query(
          `UPDATE tasks AS t
           SET status = $1, updated_at = NOW()
           FROM project_tasks AS pt
           WHERE pt.task_id = t.id
             AND pt.project_id = $2
             AND pt.section_id = $3
             AND pt.is_primary = TRUE
             AND t.deleted_at IS NULL`,
          [finalName, projectId, sectionId],
        );
      }

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'section',
        aggregateId: sectionId,
        eventType: 'section.updated',
        actorId,
        payload: {
          workspaceId,
          projectId,
          sectionId,
          oldName: current.name,
          name: finalName,
          isDone: finalIsDone,
        },
      });

      return {
        id: sectionId,
        projectId,
        name: finalName,
        rank: current.rank,
        isDone: finalIsDone,
      };
    });
  }

  /**
   * Sắp xếp lại vị trí cột (section) theo Lexorank O(1).
   */
  async moveSectionInProject(input: MoveSectionInput): Promise<{
    projectId: string;
    sectionId: string;
    rank: string;
    rebalanced: boolean;
  }> {
    const workspaceId = String(input.workspaceId);
    const projectId = String(input.projectId);
    const sectionId = String(input.sectionId);
    const prevSectionId = input.prevSectionId !== null ? String(input.prevSectionId) : null;
    const nextSectionId = input.nextSectionId !== null ? String(input.nextSectionId) : null;
    const actorId = String(input.actorId);

    if (prevSectionId === sectionId || nextSectionId === sectionId) {
      throw new ValidationError('prevSectionId và nextSectionId không được trùng sectionId.');
    }
    if (prevSectionId !== null && prevSectionId === nextSectionId) {
      throw new ValidationError('prevSectionId và nextSectionId phải khác nhau.');
    }

    return this.txRunner.withTransaction(async (tx) => {
      const lockIds = Array.from(
        new Set([
          sectionId,
          ...(prevSectionId ? [prevSectionId] : []),
          ...(nextSectionId ? [nextSectionId] : []),
        ]),
      ).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));

      const locked = await tx.query<{ id: string; rank: string }>(
        `SELECT id::text AS id, rank
         FROM sections
         WHERE workspace_id = $1 AND project_id = $2 AND id = ANY($3::bigint[])
         ORDER BY id ASC
         FOR UPDATE`,
        [workspaceId, projectId, lockIds],
      );
      const map = new Map(locked.rows.map((r) => [r.id, r.rank]));

      if (!map.has(sectionId)) {
        throw new NotFoundError(`Section ${sectionId} not found in project ${projectId}.`);
      }
      if (prevSectionId !== null && !map.has(prevSectionId)) {
        throw new ConflictError('Previous section no longer exists.', 'STALE_ORDER_POSITION');
      }
      if (nextSectionId !== null && !map.has(nextSectionId)) {
        throw new ConflictError('Next section no longer exists.', 'STALE_ORDER_POSITION');
      }

      let prevRank = prevSectionId ? (map.get(prevSectionId) ?? null) : null;
      let nextRank = nextSectionId ? (map.get(nextSectionId) ?? null) : null;
      let rebalanced = false;
      let newRank: string;

      try {
        newRank = generateRankBetween(prevRank, nextRank);
      } catch (err) {
        if (!(err instanceof RankCollisionError)) throw err;
        await this.rebalanceProjectSections(tx, workspaceId, projectId);
        rebalanced = true;
        const refreshed = await tx.query<{ id: string; rank: string }>(
          `SELECT id::text AS id, rank FROM sections WHERE project_id = $1 AND id = ANY($2::bigint[])`,
          [projectId, [prevSectionId, nextSectionId].filter(Boolean)],
        );
        const rMap = new Map(refreshed.rows.map((r) => [r.id, r.rank]));
        prevRank = prevSectionId ? (rMap.get(prevSectionId) ?? null) : null;
        nextRank = nextSectionId ? (rMap.get(nextSectionId) ?? null) : null;
        newRank = generateRankBetween(prevRank, nextRank);
      }

      if (newRank.length > MAX_RANK_LENGTH) {
        await this.rebalanceProjectSections(tx, workspaceId, projectId);
        rebalanced = true;
        const refreshed = await tx.query<{ id: string; rank: string }>(
          `SELECT id::text AS id, rank FROM sections WHERE project_id = $1 AND id = ANY($2::bigint[])`,
          [projectId, [prevSectionId, nextSectionId].filter(Boolean)],
        );
        const rMap = new Map(refreshed.rows.map((r) => [r.id, r.rank]));
        prevRank = prevSectionId ? (rMap.get(prevSectionId) ?? null) : null;
        nextRank = nextSectionId ? (rMap.get(nextSectionId) ?? null) : null;
        newRank = generateRankBetween(prevRank, nextRank);
      }

      await tx.query(
        `UPDATE sections SET rank = $1, updated_at = NOW() WHERE id = $2`,
        [newRank, sectionId],
      );

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'section',
        aggregateId: sectionId,
        eventType: 'section.moved',
        actorId,
        payload: { workspaceId, projectId, sectionId, rank: newRank, rebalanced },
      });

      return { projectId, sectionId, rank: newRank, rebalanced };
    });
  }

  /**
   * Cập nhật thông tin chi tiết của task (`title`, `description`, `priority`, `assigneeId`).
   */
  async updateTaskDetails(input: UpdateTaskDetailsInput): Promise<UpdateTaskDetailsResult> {
    const workspaceId = String(input.workspaceId);
    const taskId = String(input.taskId);
    const actorId = String(input.actorId);

    if (input.title !== undefined && !input.title.trim()) {
      throw new ValidationError('Tiêu đề task không được để trống.');
    }

    return this.txRunner.withTransaction(async (tx) => {
      const lockRes = await tx.query<{
        id: string;
        title: string;
        description: string | null;
        priority: string;
        assignee_id: string | null;
        primary_project_id: string | null;
      }>(
        `SELECT id::text AS id,
                title,
                description,
                priority,
                assignee_id::text AS assignee_id,
                COALESCE(primary_project_id, project_id)::text AS primary_project_id
         FROM tasks
         WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
         FOR UPDATE`,
        [taskId, workspaceId],
      );
      const existing = lockRes.rows[0];
      if (!existing) {
        throw new NotFoundError(`Task ${taskId} not found.`);
      }

      const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
      const nextDescription =
        input.description !== undefined ? input.description : existing.description;
      const nextPriority = input.priority ?? existing.priority;
      const nextAssigneeId =
        input.assigneeId !== undefined
          ? input.assigneeId !== null
            ? String(input.assigneeId)
            : null
          : existing.assignee_id;

      await tx.query(
        `UPDATE tasks
         SET title = $1,
             description = $2,
             priority = $3,
             assignee_id = $4,
             updated_at = NOW()
         WHERE id = $5 AND workspace_id = $6`,
        [nextTitle, nextDescription, nextPriority, nextAssigneeId, taskId, workspaceId],
      );

      const projRes = await tx.query<{ project_id: string }>(
        `SELECT DISTINCT project_id::text AS project_id
         FROM project_tasks
         WHERE workspace_id = $1 AND task_id = $2`,
        [workspaceId, taskId],
      );
      const projectIds = Array.from(
        new Set<string>([
          ...projRes.rows.map((r) => r.project_id),
          ...(existing.primary_project_id ? [existing.primary_project_id] : []),
        ]),
      );

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'task',
        aggregateId: taskId,
        eventType: 'task.updated',
        actorId,
        payload: {
          workspaceId,
          taskId,
          projectIds,
          title: nextTitle,
          description: nextDescription,
          priority: nextPriority,
          assigneeId: nextAssigneeId,
        },
      });

      return {
        taskId,
        title: nextTitle,
        description: nextDescription,
        priority: nextPriority,
        assigneeId: nextAssigneeId,
        projectIds,
      };
    });
  }

  /**
   * Xóa mềm task (`deleted_at = NOW()`), dọn cạnh phụ thuộc DAG và phát sự kiện Outbox.
   */
  async softDeleteTask(input: SoftDeleteTaskInput): Promise<{ taskId: string; deleted: boolean }> {
    const workspaceId = String(input.workspaceId);
    const taskId = String(input.taskId);
    const actorId = String(input.actorId);

    return this.txRunner.withTransaction(async (tx) => {
      const lockRes = await tx.query<{
        id: string;
        primary_project_id: string | null;
      }>(
        `SELECT id::text AS id,
                COALESCE(primary_project_id, project_id)::text AS primary_project_id
         FROM tasks
         WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
         FOR UPDATE`,
        [taskId, workspaceId],
      );
      const existing = lockRes.rows[0];
      if (!existing) {
        throw new NotFoundError(`Task ${taskId} not found.`);
      }

      const projRes = await tx.query<{ project_id: string }>(
        `SELECT DISTINCT project_id::text AS project_id
         FROM project_tasks
         WHERE workspace_id = $1 AND task_id = $2`,
        [workspaceId, taskId],
      );
      const projectIds = Array.from(
        new Set<string>([
          ...projRes.rows.map((r) => r.project_id),
          ...(existing.primary_project_id ? [existing.primary_project_id] : []),
        ]),
      );

      await tx.query(
        `UPDATE tasks SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND workspace_id = $2`,
        [taskId, workspaceId],
      );
      await tx.query(
        `DELETE FROM task_dependencies
         WHERE workspace_id = $1 AND (blocking_task_id = $2 OR blocked_task_id = $2)`,
        [workspaceId, taskId],
      );

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'task',
        aggregateId: taskId,
        eventType: 'task.deleted',
        actorId,
        payload: { workspaceId, taskId, projectIds },
      });

      return { taskId, deleted: true };
    });
  }

  private async rebalanceProjectSections(
    tx: DbClient,
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    const rowsRes = await tx.query<{ id: string }>(
      `SELECT id::text AS id
       FROM sections
       WHERE workspace_id = $1 AND project_id = $2
       ORDER BY rank COLLATE "C" ASC, id ASC
       FOR UPDATE`,
      [workspaceId, projectId],
    );
    const rows = rowsRes.rows;
    if (rows.length === 0) return;

    const balanced = generateBalancedRanks(rows.length);
    const ids = rows.map((r) => r.id);
    await tx.query(
      `UPDATE sections AS s
       SET rank = v.new_rank, updated_at = NOW()
       FROM unnest($1::bigint[], $2::text[]) AS v(id, new_rank)
       WHERE s.id = v.id`,
      [ids, balanced],
    );
  }
}
