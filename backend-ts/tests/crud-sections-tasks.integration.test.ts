import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { AuthConfig } from '../src/auth/types.js';
import { buildHttpApp } from '../src/http/app.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

const AUTH_CONFIG: AuthConfig = {
  jwtSecret: 'crud-test-jwt-secret-key-at-least-32chars',
  bridgeSecret: 'crud-test-bridge-secret-key-32-chars',
  cookieName: 'ninespace_v2_token',
  sessionTtlSeconds: 3600,
};

describe('Work Graph CRUD Integration (Sections Lexorank, Task Update/Delete, Board DAG/Members)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let workspaceId: string;
  let projectId: string;
  let ownerId: string;
  let memberId: string;
  let viewerId: string;
  let secTodoId: string;
  let secDoneId: string;
  let ownerToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    app = await buildHttpApp({ pool, authConfig: AUTH_CONFIG, logger: false });
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  beforeEach(async () => {
    const seed = await resetSchemaAndSeed(pool);
    workspaceId = seed.workspaceId;
    projectId = seed.projectId;
    ownerId = seed.userId;
    secTodoId = seed.sectionIds[0];
    secDoneId = seed.sectionIds[1];

    const phpHash = (await hashPassword('Secret123!', 4)).replace(/^\$2b\$/, '$2y$');
    await pool.query(`UPDATE users SET password = $1 WHERE id = $2`, [phpHash, ownerId]);

    const addUser = async (email: string) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (name, email, password, role, account_group)
         VALUES ($1, $1, $2, 'member', 'customer')
         RETURNING id::text AS id`,
        [email, phpHash],
      );
      return r.rows[0]!.id;
    };

    memberId = await addUser('crud-member@9space.test');
    viewerId = await addUser('crud-viewer@9space.test');

    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role)
       VALUES ($1, $2, 'member'), ($1, $3, 'viewer')`,
      [projectId, memberId, viewerId],
    );

    const loginToken = async (email: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v2/auth/login',
        payload: { login: email, password: 'Secret123!', workspaceId },
      });
      return res.json<{ data: { accessToken: string } }>().data.accessToken;
    };

    ownerToken = await loginToken('actor@9space.test');
    viewerToken = await loginToken('crud-viewer@9space.test');
  });

  it('hỗ trợ tạo, đổi tên (đồng bộ tasks.status), sắp xếp cột theo Lexorank và chặn Viewer (403)', async () => {
    const createTask = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { title: 'Task Sync Status', sectionId: secTodoId },
    });
    expect(createTask.statusCode).toBe(201);
    const taskId = createTask.json<{ data: { taskId: string } }>().data.taskId;

    // Viewer bị chặn tạo/sửa/xếp cột (403)
    const viewerSec = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/sections`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { name: 'Blocked Sec' },
    });
    expect(viewerSec.statusCode).toBe(403);

    // Tạo cột mới "Đang kiểm duyệt"
    const createdSec = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/sections`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Đang kiểm duyệt', isDone: false },
    });
    expect(createdSec.statusCode).toBe(201);
    const secReviewId = createdSec.json<{ data: { id: string } }>().data.id;

    // Tạo trùng tên cột -> 409 SECTION_NAME_EXISTS
    const dupSec = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/sections`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Đang kiểm duyệt' },
    });
    expect(dupSec.statusCode).toBe(409);
    expect(dupSec.json<{ error: { code: string } }>().error.code).toBe('SECTION_NAME_EXISTS');

    // Đổi tên cột secTodo ("Cần làm" -> "Backlog Mới") và kiểm tra tasks.status đồng bộ theo
    const renamedSec = await app.inject({
      method: 'PATCH',
      url: `/api/v2/projects/${projectId}/sections/${secTodoId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Backlog Mới' },
    });
    expect(renamedSec.statusCode).toBe(200);

    const taskRow = await pool.query<{ status: string }>(`SELECT status FROM tasks WHERE id = $1`, [
      taskId,
    ]);
    expect(taskRow.rows[0]?.status).toBe('Backlog Mới');

    // Di chuyển cột "Đang kiểm duyệt" chen vào giữa "Backlog Mới" (secTodo) và "Hoàn thành" (secDone)
    const movedSec = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/sections/${secReviewId}/move`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { prevSectionId: secTodoId, nextSectionId: secDoneId },
    });
    expect(movedSec.statusCode).toBe(200);

    const boardRes = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${projectId}/board`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(boardRes.statusCode).toBe(200);
    const boardData = boardRes.json<{
      data: {
        sections: Array<{ id: string; name: string }>;
        members: Array<{ id: string; role: string }>;
      };
    }>().data;
    expect(boardData.sections.map((s) => s.id)).toEqual([secTodoId, secReviewId, secDoneId]);
    expect(boardData.members.map((m) => m.id)).toEqual(
      expect.arrayContaining([ownerId, memberId, viewerId]),
    );
  });

  it('cập nhật chi tiết task (PATCH), trả về edges cho Timeline, và xóa mềm (DELETE) kèm dọn DAG edges', async () => {
    const createA = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        title: 'Task Alpha',
        sectionId: secTodoId,
        startAt: '2026-12-01T09:00:00Z',
        dueAt: '2026-12-02T17:00:00Z',
      },
    });
    const createB = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        title: 'Task Beta',
        sectionId: secTodoId,
        startAt: '2026-12-03T09:00:00Z',
        dueAt: '2026-12-04T17:00:00Z',
      },
    });
    const taskA = createA.json<{ data: { taskId: string } }>().data.taskId;
    const taskB = createB.json<{ data: { taskId: string } }>().data.taskId;

    // Tạo cạnh A -> B
    const depRes = await app.inject({
      method: 'POST',
      url: `/api/v2/tasks/${taskA}/dependencies`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { blockedTaskId: taskB },
    });
    expect(depRes.statusCode).toBe(201);

    // Viewer bị chặn PATCH và DELETE (403)
    const viewerPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v2/tasks/${taskA}`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { title: 'Hacked Title' },
    });
    expect(viewerPatch.statusCode).toBe(403);

    const viewerDel = await app.inject({
      method: 'DELETE',
      url: `/api/v2/tasks/${taskA}`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerDel.statusCode).toBe(403);

    // Owner cập nhật description, priority, assigneeId
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v2/tasks/${taskA}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        title: 'Task Alpha Updated',
        description: 'Chi tiết công việc mới',
        priority: 'Urgent',
        assigneeId: memberId,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json<{ data: { title: string; assigneeId: string } }>().data).toMatchObject({
      title: 'Task Alpha Updated',
      assigneeId: memberId,
    });

    // Kiểm tra board trả về description, assignee_name và dependencies (1 edge)
    const boardBeforeDel = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${projectId}/board`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const dataBefore = boardBeforeDel.json<{
      data: {
        tasks: Array<{ task_id: string; description: string | null; assignee_id: string | null }>;
        dependencies: Array<{ blocking_task_id: string; blocked_task_id: string }>;
      };
    }>().data;
    expect(dataBefore.dependencies).toHaveLength(1);
    expect(dataBefore.tasks.find((t) => t.task_id === taskA)?.description).toBe(
      'Chi tiết công việc mới',
    );

    // Xóa mềm Task A -> 200, biến mất khỏi board, dọn sạch DAG edges và ghi outbox task.deleted
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v2/tasks/${taskA}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json<{ data: { deleted: boolean } }>().data.deleted).toBe(true);

    const boardAfterDel = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${projectId}/board`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const dataAfter = boardAfterDel.json<{
      data: {
        tasks: Array<{ task_id: string }>;
        dependencies: unknown[];
      };
    }>().data;
    expect(dataAfter.tasks.map((t) => t.task_id)).toEqual([taskB]);
    expect(dataAfter.dependencies).toHaveLength(0);

    const delOutbox = await pool.query<{ event_type: string }>(
      `SELECT event_type FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'task.deleted'`,
      [taskA],
    );
    expect(delOutbox.rows).toHaveLength(1);

    // Xóa lần 2 -> 404 NotFound
    const delAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v2/tasks/${taskA}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(delAgain.statusCode).toBe(404);
  });
});
