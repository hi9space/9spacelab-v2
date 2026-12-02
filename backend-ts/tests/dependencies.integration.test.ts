import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { CyclicDependencyError, ValidationError } from '../src/common/errors.js';
import { PgTransactionRunner } from '../src/db/pool.js';
import { DependencyGraphService } from '../src/dependencies/dependency-graph.service.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

const isoDay = (d: number) => new Date(Date.UTC(2026, 10, d, 9, 0, 0));

describe('DependencyGraphService PostgreSQL Integration & Concurrency', () => {
  let pool: Pool;
  let service: DependencyGraphService;
  let workspaceId: string;
  let userId: string;
  let projectId: string;

  beforeAll(() => {
    pool = createTestPool();
    service = new DependencyGraphService(new PgTransactionRunner(pool));
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    const seed = await resetSchemaAndSeed(pool);
    workspaceId = seed.workspaceId;
    userId = seed.userId;
    projectId = seed.projectId;
  });

  async function createTask(
    title: string,
    startDay: number | null = null,
    dueDay: number | null = null,
  ): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO tasks (workspace_id, title, primary_project_id, creator_id, start_at, due_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id::text AS id`,
      [
        workspaceId,
        title,
        projectId,
        userId,
        startDay !== null ? isoDay(startDay).toISOString() : null,
        dueDay !== null ? isoDay(dueDay).toISOString() : null,
      ],
    );
    return res.rows[0]!.id;
  }

  it('rejects self-dependency immediately', async () => {
    const taskA = await createTask('Task A');

    await expect(
      service.addDependency({
        workspaceId,
        blockingTaskId: taskA,
        blockedTaskId: taskA,
        actorId: userId,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('creates chain A -> B -> C and rejects C -> A with CYCLIC_DEPENDENCY_DETECTED and exact cyclePath', async () => {
    const a = await createTask('Task A');
    const b = await createTask('Task B');
    const c = await createTask('Task C');

    await service.addDependency({ workspaceId, blockingTaskId: a, blockedTaskId: b, actorId: userId });
    await service.addDependency({ workspaceId, blockingTaskId: b, blockedTaskId: c, actorId: userId });

    let caught: unknown;
    try {
      await service.addDependency({ workspaceId, blockingTaskId: c, blockedTaskId: a, actorId: userId });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CyclicDependencyError);
    const cycleErr = caught as CyclicDependencyError;
    expect(cycleErr.code).toBe('CYCLIC_DEPENDENCY_DETECTED');
    expect(cycleErr.cyclePath).toEqual([c, a, b, c]);
  });

  it('allows Diamond DAG (A->B, A->C, B->D, C->D) and shifts D accurately by latest branch in single ACID transaction', async () => {
    // A: Nov 1..3
    // B: Nov 4..8 (buffer +1 sau A, duration 4d)
    // C: Nov 4..5 (buffer +1 sau A, duration 1d)
    // D: Nov 9..11 (buffer +1 sau B, buffer +4 sau C, duration 2d)
    const a = await createTask('A', 1, 3);
    const b = await createTask('B', 4, 8);
    const c = await createTask('C', 4, 5);
    const d = await createTask('D', 9, 11);

    await service.addDependency({ workspaceId, blockingTaskId: a, blockedTaskId: b, actorId: userId });
    await service.addDependency({ workspaceId, blockingTaskId: a, blockedTaskId: c, actorId: userId });
    await service.addDependency({ workspaceId, blockingTaskId: b, blockedTaskId: d, actorId: userId });
    await service.addDependency({ workspaceId, blockingTaskId: c, blockedTaskId: d, actorId: userId });

    // 1. CONSUME_BUFFER: đẩy A lên Nov 3..6 (+3 ngày so với due cũ)
    // -> B ban đầu start Nov 4 < Nov 6 nên B dịch sang Nov 6..10
    // -> C ban đầu start Nov 4 < Nov 6 nên C dịch sang Nov 6..7
    // -> D ban đầu start Nov 9: B đòi >= Nov 10, C đòi >= Nov 7 -> D chốt theo nhánh B trễ nhất = Nov 10..12
    const consumeRes = await service.shiftTaskDates({
      workspaceId,
      taskId: a,
      newStartAt: isoDay(3),
      newDueAt: isoDay(6),
      shiftMode: 'CONSUME_BUFFER',
      actorId: userId,
    });

    const dConsume = consumeRes.shiftedTasks.find((t) => t.taskId === d);
    expect(dConsume?.newStartAt?.toISOString()).toBe(isoDay(10).toISOString());
    expect(dConsume?.newDueAt?.toISOString()).toBe(isoDay(12).toISOString());

    const dbRes1 = await pool.query<{ id: string; start_at: Date; due_at: Date }>(
      `SELECT id::text AS id, start_at, due_at FROM tasks WHERE id = $1`,
      [d],
    );
    expect(new Date(dbRes1.rows[0]!.start_at).toISOString()).toBe(isoDay(10).toISOString());
    expect(new Date(dbRes1.rows[0]!.due_at).toISOString()).toBe(isoDay(12).toISOString());

    // 2. MAINTAIN_BUFFER: đẩy A tiếp từ Nov 3..6 lên Nov 5..9 (+3 ngày)
    // Hiện tại trước bước này: A(3..6), B(6..10, buf=0), C(6..7, buf=0), D(10..12, buf_B=0, buf_C=3)
    // Đẩy A -> 5..9 => B -> 9..13, C -> 9..10 => D: B+0=13, C+3=13 => D -> 13..15
    const maintainRes = await service.shiftTaskDates({
      workspaceId,
      taskId: a,
      newStartAt: isoDay(5),
      newDueAt: isoDay(9),
      shiftMode: 'MAINTAIN_BUFFER',
      actorId: userId,
    });

    const dMaintain = maintainRes.shiftedTasks.find((t) => t.taskId === d);
    expect(dMaintain?.newStartAt?.toISOString()).toBe(isoDay(13).toISOString());
    expect(dMaintain?.newDueAt?.toISOString()).toBe(isoDay(15).toISOString());

    const outboxRes = await pool.query<{ event_type: string }>(
      `SELECT event_type FROM outbox_events WHERE event_type = 'task.dates_shifted' ORDER BY id ASC`,
    );
    expect(outboxRes.rows).toHaveLength(2);
  });

  it('prevents race condition under Promise.all when adding A -> B and B -> A concurrently: exactly 1 succeeds and 1 fails', async () => {
    const a = await createTask('Race A');
    const b = await createTask('Race B');

    const outcomes = await Promise.allSettled([
      service.addDependency({ workspaceId, blockingTaskId: a, blockedTaskId: b, actorId: userId }),
      service.addDependency({ workspaceId, blockingTaskId: b, blockedTaskId: a, actorId: userId }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(CyclicDependencyError);
    expect((err as CyclicDependencyError).code).toBe('CYCLIC_DEPENDENCY_DETECTED');

    const countRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM task_dependencies WHERE workspace_id = $1`,
      [workspaceId],
    );
    expect(countRes.rows[0]?.cnt).toBe('1');
  });
});
