import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { ConflictError } from '../src/common/errors.js';
import { PgTransactionRunner } from '../src/db/pool.js';
import { OrderingService } from '../src/ordering/ordering.service.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

describe('OrderingService PostgreSQL Integration & Concurrency', () => {
  let pool: Pool;
  let ordering: OrderingService;
  let workspaceId: string;
  let userId: string;
  let projectId: string;
  let sectionTodoId: string;
  let sectionDoneId: string;

  beforeAll(() => {
    pool = createTestPool();
    ordering = new OrderingService(new PgTransactionRunner(pool));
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

  async function createTaskInSection(
    title: string,
    rank: string,
    sectionId = sectionTodoId,
    projId = projectId,
  ): Promise<string> {
    const tRes = await pool.query<{ id: string }>(
      `INSERT INTO tasks (workspace_id, title, primary_project_id, creator_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id::text AS id`,
      [workspaceId, title, projId, userId],
    );
    const taskId = tRes.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
       VALUES ($1, $2, $3, $4, $5, TRUE)`,
      [workspaceId, projId, sectionId, taskId, rank],
    );
    return taskId;
  }

  it('inserts 100 tasks consecutively into the exact same slot, triggers rebalance when length > 32, and preserves COLLATE "C" order', async () => {
    // Khởi tạo khe hẹp dài 21 ký tự để sau ~70 lần chèn liên tiếp vào đúng 1 vị trí,
    // độ dài rank vượt ngưỡng 32 ký tự và tự động kích hoạt rebalanceSectionRanks.
    const anchorFirst = await createTaskInSection('Anchor First', `${'V'.repeat(20)}F`);
    const anchorSecond = await createTaskInSection('Anchor Second', `${'V'.repeat(20)}G`);

    let currentNextId = anchorSecond;
    const expectedMiddleOrder: string[] = [];
    let rebalanceCount = 0;

    // Tạo 100 task ở cuối rồi lần lượt kéo vào ngay giữa anchorFirst và currentNextId
    // Thứ tự kỳ vọng cuối cùng: [anchorFirst, task_100, task_99, ..., task_1, anchorSecond]
    for (let i = 1; i <= 100; i++) {
      const tid = await createTaskInSection(`Task ${i}`, `z${String(i).padStart(3, '0')}`);
      const res = await ordering.moveTaskInProject({
        workspaceId,
        projectId,
        taskId: tid,
        targetSectionId: sectionTodoId,
        prevTaskId: anchorFirst,
        nextTaskId: currentNextId,
        actorId: userId,
      });

      if (res.rebalanced) {
        rebalanceCount++;
      }
      expectedMiddleOrder.unshift(tid);
      currentNextId = tid;
    }

    // Vì chèn 100 lần vào đúng 1 khe vượt 32 ký tự nên rebalance bắt buộc đã kích hoạt ít nhất 1 lần
    expect(rebalanceCount).toBeGreaterThanOrEqual(1);

    const orderedRes = await pool.query<{ task_id: string; rank: string }>(
      `SELECT task_id::text AS task_id, rank
       FROM project_tasks
       WHERE project_id = $1 AND section_id = $2
       ORDER BY rank COLLATE "C" ASC, id ASC`,
      [projectId, sectionTodoId],
    );

    const actualTaskIds = orderedRes.rows.map((r) => r.task_id);
    expect(actualTaskIds).toEqual([anchorFirst, ...expectedMiddleOrder, anchorSecond]);

    // Kiểm tra sau rebalance, độ dài rank vẫn gọn <= 32 ký tự và không có rank nào trùng nhau
    const ranks = orderedRes.rows.map((r) => r.rank);
    expect(new Set(ranks).size).toBe(102);
    for (const r of ranks) {
      expect(r.length).toBeLessThanOrEqual(32);
    }
  });

  it('updates only 1 row in project_tasks and writes task.moved / task.section_changed to outbox_events in the same ACID transaction', async () => {
    const taskA = await createTaskInSection('Task A', 'A');
    const taskB = await createTaskInSection('Task B', 'V');

    // Gắn Task A vào một project thứ 2 (multi-homing) để kiểm chứng không bị ảnh hưởng chéo
    const proj2Res = await pool.query<{ id: string }>(
      `INSERT INTO projects (workspace_id, name, owner_id) VALUES ($1, 'Project 2', $2) RETURNING id::text AS id`,
      [workspaceId, userId],
    );
    const proj2Id = proj2Res.rows[0]!.id;
    const sec2Res = await pool.query<{ id: string }>(
      `INSERT INTO sections (workspace_id, project_id, name, rank) VALUES ($1, $2, 'Backlog', 'F') RETURNING id::text AS id`,
      [workspaceId, proj2Id],
    );
    const sec2Id = sec2Res.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
       VALUES ($1, $2, $3, $4, 'F', FALSE)`,
      [workspaceId, proj2Id, sec2Id, taskA],
    );

    // 1. Move cùng section -> task.moved
    const moved = await ordering.moveTaskInProject({
      workspaceId,
      projectId,
      taskId: taskA,
      targetSectionId: sectionTodoId,
      prevTaskId: taskB,
      nextTaskId: null,
      actorId: userId,
    });
    expect(moved.eventType).toBe('task.moved');

    // 2. Move sang section khác -> task.section_changed
    const sectionChanged = await ordering.moveTaskInProject({
      workspaceId,
      projectId,
      taskId: taskA,
      targetSectionId: sectionDoneId,
      prevTaskId: null,
      nextTaskId: null,
      actorId: userId,
    });
    expect(sectionChanged.eventType).toBe('task.section_changed');

    // Rank của Task A ở Project 2 phải giữ nguyên 'F'
    const p2Row = await pool.query<{ rank: string }>(
      `SELECT rank FROM project_tasks WHERE project_id = $1 AND task_id = $2`,
      [proj2Id, taskA],
    );
    expect(p2Row.rows[0]?.rank).toBe('F');

    const outboxRes = await pool.query<{ event_type: string; payload: Record<string, unknown> }>(
      `SELECT event_type, payload FROM outbox_events ORDER BY id ASC`,
    );
    expect(outboxRes.rows.map((r) => r.event_type)).toEqual([
      'task.moved',
      'task.section_changed',
    ]);
  });

  it('rejects prevRank > nextRank with 409 ConflictError', async () => {
    const taskLow = await createTaskInSection('Low', 'A');
    const taskHigh = await createTaskInSection('High', 'z');
    const taskMove = await createTaskInSection('Moving', 'V');

    await expect(
      ordering.moveTaskInProject({
        workspaceId,
        projectId,
        taskId: taskMove,
        targetSectionId: sectionTodoId,
        prevTaskId: taskHigh, // Sai thứ tự: 'z' > 'A'
        nextTaskId: taskLow,
        actorId: userId,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('handles concurrent Promise.all moves into the exact same slot without duplicate ranks', async () => {
    const left = await createTaskInSection('Left', 'F');
    const right = await createTaskInSection('Right', 'V');

    const movingIds: string[] = [];
    for (let i = 1; i <= 8; i++) {
      movingIds.push(await createTaskInSection(`Concurrent ${i}`, `k${i}`));
    }

    const results = await Promise.all(
      movingIds.map((tid) =>
        ordering.moveTaskInProject({
          workspaceId,
          projectId,
          taskId: tid,
          targetSectionId: sectionTodoId,
          prevTaskId: left,
          nextTaskId: right,
          actorId: userId,
        }),
      ),
    );

    expect(results).toHaveLength(8);
    const orderedRes = await pool.query<{ task_id: string; rank: string }>(
      `SELECT task_id::text AS task_id, rank
       FROM project_tasks
       WHERE project_id = $1 AND section_id = $2
       ORDER BY rank COLLATE "C" ASC, id ASC`,
      [projectId, sectionTodoId],
    );
    const ranks = orderedRes.rows.map((r) => r.rank);
    expect(new Set(ranks).size).toBe(10); // Không có bất kỳ 2 task nào trùng rank
    expect(orderedRes.rows[0]?.task_id).toBe(left);
    expect(orderedRes.rows[9]?.task_id).toBe(right);
  });
});
