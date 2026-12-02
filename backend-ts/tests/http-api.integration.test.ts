import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signBridgeHeaders } from '../src/auth/bridge-hmac.js';
import { hashPassword } from '../src/auth/password.js';
import type { AuthConfig } from '../src/auth/types.js';
import { buildHttpApp } from '../src/http/app.js';
import { createTestPool, resetSchemaAndSeed } from './helpers/pg-test-harness.js';

const AUTH_CONFIG: AuthConfig = {
  jwtSecret: 'test-jwt-secret-key-9spacelab-32chars',
  bridgeSecret: 'test-bridge-hmac-secret-9spacelab-32',
  cookieName: 'ninespace_v2_token',
  sessionTtlSeconds: 3600,
};

interface SeedUsersAndProject {
  workspaceId: string;
  projectId: string;
  secTodoId: string;
  secDoingId: string;
  secDoneId: string;
  owner: { id: string; email: string; phone: string; password: string };
  spatieAdmin: { id: string; email: string; phone: string; password: string };
  member: { id: string; email: string; phone: string; password: string };
  viewer: { id: string; email: string; phone: string; password: string };
  outsider: { id: string; email: string; phone: string; password: string };
  pendingUser: { id: string; email: string; password: string };
  inactiveUser: { id: string; email: string; password: string };
}

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) {
    throw new Error('Missing set-cookie header');
  }
  const pair = first.split(';')[0];
  if (!pair) {
    throw new Error('Malformed set-cookie header');
  }
  return pair;
}

describe('HTTP API Server, Auth Bridge ($2y$ + JWT/Cookie/HMAC) & RBAC Integration Tests', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let seed: SeedUsersAndProject;

  beforeAll(async () => {
    pool = createTestPool();
    app = await buildHttpApp({
      pool,
      authConfig: AUTH_CONFIG,
      logger: false,
    });
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  beforeEach(async () => {
    const base = await resetSchemaAndSeed(pool);
    const workspaceId = base.workspaceId;

    // Hash $2y$04 tạo nhanh cho test + vector chuẩn $2y$10$ của Laravel UserFactory ('password')
    const fastPhpBcrypt = (await hashPassword('Secret123!', 4)).replace(/^\$2b\$/, '$2y$');
    const laravelFactoryHash = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi';

    const insertUser = async (params: {
      name: string;
      email: string;
      phone: string | null;
      passwordHash: string;
      role?: string;
      accountGroup?: string;
      isActive?: boolean;
      status?: string;
    }): Promise<string> => {
      const res = await pool.query<{ id: string }>(
        `INSERT INTO users (name, email, phone, password, role, account_group, is_active, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id::text AS id`,
        [
          params.name,
          params.email,
          params.phone,
          params.passwordHash,
          params.role ?? 'member',
          params.accountGroup ?? 'customer',
          params.isActive ?? true,
          params.status ?? 'active',
        ],
      );
      return res.rows[0]!.id;
    };

    const ownerId = await insertUser({
      name: 'Project Owner',
      email: 'owner@9space.test',
      phone: '0901000001',
      passwordHash: laravelFactoryHash,
    });
    const spatieAdminId = await insertUser({
      name: 'Spatie Admin',
      email: 'admin@9space.test',
      phone: '0901000002',
      passwordHash: fastPhpBcrypt,
      role: 'member',
      accountGroup: 'customer',
    });
    const memberId = await insertUser({
      name: 'Project Member',
      email: 'member@9space.test',
      phone: '0901000003',
      passwordHash: fastPhpBcrypt,
    });
    const viewerId = await insertUser({
      name: 'Project Viewer',
      email: 'viewer@9space.test',
      phone: '0901000004',
      passwordHash: fastPhpBcrypt,
    });
    const outsiderId = await insertUser({
      name: 'Workspace Outsider',
      email: 'outsider@9space.test',
      phone: '0901000005',
      passwordHash: fastPhpBcrypt,
    });
    const pendingId = await insertUser({
      name: 'Pending User',
      email: 'pending@9space.test',
      phone: null,
      passwordHash: fastPhpBcrypt,
      isActive: false,
      status: 'pending',
    });
    const inactiveId = await insertUser({
      name: 'Inactive User',
      email: 'inactive@9space.test',
      phone: null,
      passwordHash: fastPhpBcrypt,
      isActive: false,
      status: 'active',
    });

    // Gán Spatie Role 'admin' qua model_has_roles giống hệt Laravel
    const roleRes = await pool.query<{ id: string }>(
      `INSERT INTO roles (name, guard_name) VALUES ('admin', 'web') RETURNING id::text AS id`,
    );
    await pool.query(
      `INSERT INTO model_has_roles (role_id, model_type, model_id) VALUES ($1, $2, $3)`,
      [roleRes.rows[0]!.id, 'App\\Models\\User', spatieAdminId],
    );

    // Tạo dự án kiểm thử riêng thuộc ownerId
    const projRes = await pool.query<{ id: string }>(
      `INSERT INTO projects (workspace_id, name, owner_id)
       VALUES ($1, 'HTTP API Project', $2)
       RETURNING id::text AS id`,
      [workspaceId, ownerId],
    );
    const projectId = projRes.rows[0]!.id;

    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role)
       VALUES ($1, $2, 'member'), ($1, $3, 'viewer')`,
      [projectId, memberId, viewerId],
    );

    const secTodo = await pool.query<{ id: string }>(
      `INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
       VALUES ($1, $2, 'Todo', 'B', FALSE)
       RETURNING id::text AS id`,
      [workspaceId, projectId],
    );
    const secDoing = await pool.query<{ id: string }>(
      `INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
       VALUES ($1, $2, 'Doing', 'D', FALSE)
       RETURNING id::text AS id`,
      [workspaceId, projectId],
    );
    const secDone = await pool.query<{ id: string }>(
      `INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
       VALUES ($1, $2, 'Done', 'F', TRUE)
       RETURNING id::text AS id`,
      [workspaceId, projectId],
    );

    seed = {
      workspaceId,
      projectId,
      secTodoId: secTodo.rows[0]!.id,
      secDoingId: secDoing.rows[0]!.id,
      secDoneId: secDone.rows[0]!.id,
      owner: { id: ownerId, email: 'owner@9space.test', phone: '0901000001', password: 'password' },
      spatieAdmin: {
        id: spatieAdminId,
        email: 'admin@9space.test',
        phone: '0901000002',
        password: 'Secret123!',
      },
      member: {
        id: memberId,
        email: 'member@9space.test',
        phone: '0901000003',
        password: 'Secret123!',
      },
      viewer: {
        id: viewerId,
        email: 'viewer@9space.test',
        phone: '0901000004',
        password: 'Secret123!',
      },
      outsider: {
        id: outsiderId,
        email: 'outsider@9space.test',
        phone: '0901000005',
        password: 'Secret123!',
      },
      pendingUser: {
        id: pendingId,
        email: 'pending@9space.test',
        password: 'Secret123!',
      },
      inactiveUser: {
        id: inactiveId,
        email: 'inactive@9space.test',
        password: 'Secret123!',
      },
    };
  });

  async function loginAs(identifier: string, password: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v2/auth/login',
      payload: {
        login: identifier,
        password,
        workspaceId: seed.workspaceId,
      },
    });
    return res;
  }

  async function insertTaskInTodo(params: {
    title: string;
    rank: string;
    creatorId: string;
    startAt?: string;
    dueAt?: string;
  }): Promise<string> {
    const tRes = await pool.query<{ id: string }>(
      `INSERT INTO tasks (workspace_id, title, primary_project_id, creator_id, assignee_id, start_at, due_at)
       VALUES ($1, $2, $3, $4, $4, $5, $6)
       RETURNING id::text AS id`,
      [
        seed.workspaceId,
        params.title,
        seed.projectId,
        params.creatorId,
        params.startAt ?? null,
        params.dueAt ?? null,
      ],
    );
    const taskId = tRes.rows[0]!.id;

    await pool.query(
      `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
       VALUES ($1, $2, $3, $4, $5, TRUE)`,
      [seed.workspaceId, seed.projectId, seed.secTodoId, taskId, params.rank],
    );
    return taskId;
  }

  it('GET /health trả về 200 healthy', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, status: 'healthy' });
  });

  it('hỗ trợ login bằng Email hoặc Phone ($2y$), Bearer JWT, HttpOnly Cookie, Auth Bridge HMAC & thu hồi Session khi Logout', async () => {
    // 1. Login bằng Phone với hash Laravel UserFactory ($2y$10$)
    const ownerRes = await loginAs(seed.owner.phone, seed.owner.password);
    expect(ownerRes.statusCode).toBe(200);
    const ownerBody = ownerRes.json<{
      ok: boolean;
      data: {
        accessToken: string;
        tokenType: string;
        sessionId: string;
        user: { id: string; email: string; phone: string };
      };
    }>();
    expect(ownerBody.ok).toBe(true);
    expect(ownerBody.data.tokenType).toBe('Bearer');
    expect(ownerBody.data.user.id).toBe(seed.owner.id);
    const ownerCookie = extractCookiePair(ownerRes.headers['set-cookie']);
    expect(ownerRes.headers['set-cookie']?.toString()).toContain('HttpOnly');

    // 2. Login bằng Email
    const memberRes = await loginAs(seed.member.email, seed.member.password);
    expect(memberRes.statusCode).toBe(200);
    expect(memberRes.json<{ data: { user: { id: string } } }>().data.user.id).toBe(seed.member.id);

    // 3. Từ chối sai mật khẩu (401) và tài khoản pending/inactive (403)
    const wrongPass = await loginAs(seed.owner.email, 'wrong-password');
    expect(wrongPass.statusCode).toBe(401);
    expect(wrongPass.json<{ error: { code: string } }>().error.code).toBe('INVALID_CREDENTIALS');

    const pendingRes = await loginAs(seed.pendingUser.email, seed.pendingUser.password);
    expect(pendingRes.statusCode).toBe(403);
    expect(pendingRes.json<{ error: { code: string } }>().error.code).toBe('ACCOUNT_PENDING');

    const inactiveRes = await loginAs(seed.inactiveUser.email, seed.inactiveUser.password);
    expect(inactiveRes.statusCode).toBe(403);
    expect(inactiveRes.json<{ error: { code: string } }>().error.code).toBe('ACCOUNT_INACTIVE');

    // 4. GET /api/v2/auth/me chưa đăng nhập -> 401
    const anonMe = await app.inject({ method: 'GET', url: '/api/v2/auth/me' });
    expect(anonMe.statusCode).toBe(401);
    expect(anonMe.json<{ error: { code: string } }>().error.code).toBe('UNAUTHENTICATED');

    // 5. GET /api/v2/auth/me qua Bearer JWT
    const bearerMe = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: { authorization: `Bearer ${ownerBody.data.accessToken}` },
    });
    expect(bearerMe.statusCode).toBe(200);
    expect(bearerMe.json<{ data: { authSource: string; user: { id: string } } }>().data).toMatchObject({
      authSource: 'bearer',
      user: { id: seed.owner.id },
    });

    // 6. GET /api/v2/auth/me qua HttpOnly Cookie
    const cookieMe = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: { cookie: ownerCookie },
    });
    expect(cookieMe.statusCode).toBe(200);
    expect(cookieMe.json<{ data: { authSource: string; user: { id: string } } }>().data).toMatchObject({
      authSource: 'cookie',
      user: { id: seed.owner.id },
    });

    // 7. GET /api/v2/auth/me qua HMAC Auth Bridge (kèm kiểm tra Spatie role 'admin')
    const bridgeHeaders = signBridgeHeaders({
      secret: AUTH_CONFIG.bridgeSecret!,
      userId: seed.spatieAdmin.id,
      workspaceId: seed.workspaceId,
    });
    const bridgeMe = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: bridgeHeaders,
    });
    expect(bridgeMe.statusCode).toBe(200);
    const bridgeData = bridgeMe.json<{
      data: { authSource: string; sessionId: string | null; user: { id: string; roles: string[] } };
    }>().data;
    expect(bridgeData.authSource).toBe('bridge');
    expect(bridgeData.sessionId).toBeNull();
    expect(bridgeData.user.id).toBe(seed.spatieAdmin.id);
    expect(bridgeData.user.roles).toContain('admin');

    // 8. Chặn Auth Bridge bị giả mạo chữ ký
    const badBridge = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: {
        ...bridgeHeaders,
        'x-bridge-user-id': seed.owner.id,
      },
    });
    expect(badBridge.statusCode).toBe(401);
    expect(badBridge.json<{ error: { code: string } }>().error.code).toBe('INVALID_BRIDGE_SIGNATURE');

    // 9. POST /api/v2/auth/logout -> thu hồi auth_sessions ngay lập tức
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v2/auth/logout',
      headers: { authorization: `Bearer ${ownerBody.data.accessToken}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    const revokedBearer = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: { authorization: `Bearer ${ownerBody.data.accessToken}` },
    });
    expect(revokedBearer.statusCode).toBe(401);
    expect(revokedBearer.json<{ error: { code: string } }>().error.code).toBe('SESSION_REVOKED');

    const revokedCookie = await app.inject({
      method: 'GET',
      url: '/api/v2/auth/me',
      headers: { cookie: ownerCookie },
    });
    expect(revokedCookie.statusCode).toBe(401);
    expect(revokedCookie.json<{ error: { code: string } }>().error.code).toBe('SESSION_REVOKED');
  });

  it('thực thi đúng RBAC (Outsider 403, Viewer chỉ đọc và bị chặn sửa ngay cả task mình tạo, Member & Spatie Admin có quyền sửa)', async () => {
    // Task được tạo bởi viewer nằm trong project mà viewer chỉ có role = 'viewer'
    const task1 = await insertTaskInTodo({
      title: 'Viewer Created Task',
      rank: 'B',
      creatorId: seed.viewer.id,
    });
    const task2 = await insertTaskInTodo({
      title: 'Member Task',
      rank: 'D',
      creatorId: seed.member.id,
    });

    const getToken = async (email: string, password: string): Promise<string> => {
      const res = await loginAs(email, password);
      return res.json<{ data: { accessToken: string } }>().data.accessToken;
    };

    const outsiderToken = await getToken(seed.outsider.email, seed.outsider.password);
    const viewerToken = await getToken(seed.viewer.email, seed.viewer.password);
    const memberToken = await getToken(seed.member.email, seed.member.password);
    const adminToken = await getToken(seed.spatieAdmin.email, seed.spatieAdmin.password);

    // Outsider bị chặn cả GET board (403) và không thấy dự án trong GET /api/v2/projects
    const outsiderProjects = await app.inject({
      method: 'GET',
      url: '/api/v2/projects',
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    expect(outsiderProjects.statusCode).toBe(200);
    expect(
      outsiderProjects.json<{ data: { projects: Array<{ id: string }> } }>().data.projects,
    ).toHaveLength(0);

    const outsiderBoard = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${seed.projectId}/board`,
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    expect(outsiderBoard.statusCode).toBe(403);

    // Viewer được phép GET /api/v2/projects, GET board (canEdit: false) và GET dependencies (200)
    const viewerProjects = await app.inject({
      method: 'GET',
      url: '/api/v2/projects',
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerProjects.statusCode).toBe(200);
    expect(
      viewerProjects
        .json<{ data: { projects: Array<{ id: string; member_role: string }> } }>()
        .data.projects.find((p) => p.id === seed.projectId)?.member_role,
    ).toBe('viewer');

    const viewerBoard = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${seed.projectId}/board`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerBoard.statusCode).toBe(200);
    expect(viewerBoard.json<{ data: { canEdit: boolean; tasks: unknown[] } }>().data.canEdit).toBe(
      false,
    );
    expect(viewerBoard.json<{ data: { tasks: unknown[] } }>().data.tasks).toHaveLength(2);

    const viewerCreate = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { title: 'Viewer Forbidden Task' },
    });
    expect(viewerCreate.statusCode).toBe(403);

    const viewerDeps = await app.inject({
      method: 'GET',
      url: `/api/v2/tasks/${task1}/dependencies`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerDeps.statusCode).toBe(200);

    // Viewer bị chặn mọi thao tác mutate kể cả với task1 do viewer tạo (khớp ProjectMemberAccess.php)
    const viewerMove = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks/${task1}/move`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { targetSectionId: seed.secDoingId },
    });
    expect(viewerMove.statusCode).toBe(403);

    const viewerAddDep = await app.inject({
      method: 'POST',
      url: `/api/v2/tasks/${task1}/dependencies`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: { blockedTaskId: task2 },
    });
    expect(viewerAddDep.statusCode).toBe(403);

    const viewerShift = await app.inject({
      method: 'POST',
      url: `/api/v2/tasks/${task1}/shift-dates`,
      headers: { authorization: `Bearer ${viewerToken}` },
      payload: {
        newStartAt: '2026-12-10T01:00:00Z',
        newDueAt: '2026-12-12T10:00:00Z',
        shiftMode: 'MAINTAIN_BUFFER',
      },
    });
    expect(viewerShift.statusCode).toBe(403);

    // Member được phép tạo task mới với Lexorank tự động, di chuyển & thêm dependency
    const memberCreate = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: {
        title: 'Member Created Task',
        sectionId: seed.secTodoId,
        priority: 'High',
      },
    });
    expect(memberCreate.statusCode).toBe(201);
    expect(memberCreate.json<{ data: { title: string; rank: string } }>().data.title).toBe(
      'Member Created Task',
    );

    const memberMove = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks/${task1}/move`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { targetSectionId: seed.secDoingId },
    });
    expect(memberMove.statusCode).toBe(200);

    // Viewer vẫn bị chặn DELETE dependency ngay cả khi edge tồn tại
    const memberAddDep = await app.inject({
      method: 'POST',
      url: `/api/v2/tasks/${task1}/dependencies`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { blockedTaskId: task2 },
    });
    expect(memberAddDep.statusCode).toBe(201);

    const viewerDelDep = await app.inject({
      method: 'DELETE',
      url: `/api/v2/tasks/${task1}/dependencies/${task2}?direction=blocking`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });
    expect(viewerDelDep.statusCode).toBe(403);

    // Spatie Admin (dù không nằm trong project_members) có toàn quyền đọc & sửa
    const adminBoard = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${seed.projectId}/board`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminBoard.statusCode).toBe(200);

    const adminDelDep = await app.inject({
      method: 'DELETE',
      url: `/api/v2/tasks/${task1}/dependencies/${task2}?direction=blocking`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminDelDep.statusCode).toBe(200);
    expect(adminDelDep.json<{ data: { removed: boolean } }>().data.removed).toBe(true);
  });

  it('thực thi trọn vẹn luồng Work Graph qua HTTP: Move O(1) + 409 STALE_ORDER_POSITION + DAG Cycle 409 + Diamond Shift Dates', async () => {
    const loginRes = await loginAs(seed.owner.email, seed.owner.password);
    const token = loginRes.json<{ data: { accessToken: string } }>().data.accessToken;
    const authHeader = { authorization: `Bearer ${token}` };

    const taskA = await insertTaskInTodo({
      title: 'Task A',
      rank: 'B',
      creatorId: seed.owner.id,
      startAt: '2026-12-01T00:00:00Z',
      dueAt: '2026-12-03T00:00:00Z',
    });
    const taskB = await insertTaskInTodo({
      title: 'Task B',
      rank: 'F',
      creatorId: seed.owner.id,
      startAt: '2026-12-04T00:00:00Z',
      dueAt: '2026-12-06T00:00:00Z',
    });
    const taskC = await insertTaskInTodo({
      title: 'Task C',
      rank: 'J',
      creatorId: seed.owner.id,
      startAt: '2026-12-05T00:00:00Z',
      dueAt: '2026-12-07T00:00:00Z',
    });
    const taskD = await insertTaskInTodo({
      title: 'Task D',
      rank: 'N',
      creatorId: seed.owner.id,
      startAt: '2026-12-09T00:00:00Z',
      dueAt: '2026-12-10T00:00:00Z',
    });

    // 1. Move Task D xen vào giữa Task A và Task B -> thứ tự Todo trở thành [A, D, B, C]
    const moveRes = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks/${taskD}/move`,
      headers: authHeader,
      payload: {
        targetSectionId: seed.secTodoId,
        prevTaskId: taskA,
        nextTaskId: taskB,
      },
    });
    expect(moveRes.statusCode).toBe(200);

    const boardRes = await app.inject({
      method: 'GET',
      url: `/api/v2/projects/${seed.projectId}/board`,
      headers: authHeader,
    });
    expect(boardRes.statusCode).toBe(200);
    const orderedIds = boardRes
      .json<{ data: { tasks: Array<{ task_id: string }> } }>()
      .data.tasks.map((t) => t.task_id);
    expect(orderedIds).toEqual([taskA, taskD, taskB, taskC]);

    // 2. Boundary ngược chiều -> 409 STALE_ORDER_POSITION
    const staleMove = await app.inject({
      method: 'POST',
      url: `/api/v2/projects/${seed.projectId}/tasks/${taskC}/move`,
      headers: authHeader,
      payload: {
        targetSectionId: seed.secTodoId,
        prevTaskId: taskB,
        nextTaskId: taskA,
      },
    });
    expect(staleMove.statusCode).toBe(409);
    expect(staleMove.json<{ error: { code: string } }>().error.code).toBe('STALE_ORDER_POSITION');

    // 3. Xây dựng Diamond DAG: A -> B, A -> C, B -> D, C -> D
    const addEdge = (blockingId: string, blockedId: string) =>
      app.inject({
        method: 'POST',
        url: `/api/v2/tasks/${blockingId}/dependencies`,
        headers: authHeader,
        payload: { blockedTaskId: blockedId },
      });

    expect((await addEdge(taskA, taskB)).statusCode).toBe(201);
    expect((await addEdge(taskA, taskC)).statusCode).toBe(201);
    expect((await addEdge(taskB, taskD)).statusCode).toBe(201);
    expect((await addEdge(taskC, taskD)).statusCode).toBe(201);

    // Idempotent duplicate edge -> 200 alreadyExisted: true
    const dupEdge = await addEdge(taskA, taskB);
    expect(dupEdge.statusCode).toBe(200);
    expect(dupEdge.json<{ data: { alreadyExisted: boolean } }>().data.alreadyExisted).toBe(true);

    // Self-dependency -> 422 SELF_DEPENDENCY_NOT_ALLOWED
    const selfDep = await addEdge(taskA, taskA);
    expect(selfDep.statusCode).toBe(422);
    expect(selfDep.json<{ error: { code: string } }>().error.code).toBe(
      'SELF_DEPENDENCY_NOT_ALLOWED',
    );

    // Tạo chu trình D -> A -> 409 CYCLIC_DEPENDENCY_DETECTED kèm cyclePath
    const cycleRes = await addEdge(taskD, taskA);
    expect(cycleRes.statusCode).toBe(409);
    const cycleErr = cycleRes.json<{ error: { code: string; cyclePath: string[] } }>().error;
    expect(cycleErr.code).toBe('CYCLIC_DEPENDENCY_DETECTED');
    expect(cycleErr.cyclePath.length).toBeGreaterThanOrEqual(3);

    // 4. GET /api/v2/tasks/:taskId/dependencies kiểm tra topology của D
    const depsOfD = await app.inject({
      method: 'GET',
      url: `/api/v2/tasks/${taskD}/dependencies`,
      headers: authHeader,
    });
    expect(depsOfD.statusCode).toBe(200);
    expect(
      depsOfD
        .json<{ data: { blockedBy: Array<{ id: string }> } }>()
        .data.blockedBy.map((t) => t.id),
    ).toEqual([taskB, taskC]);

    // 5. Shift Dates trên A tiến +2 ngày (MAINTAIN_BUFFER) -> D chỉ cập nhật đúng 1 lần theo longest path B (+2d) -> 12/12
    const shiftRes = await app.inject({
      method: 'POST',
      url: `/api/v2/tasks/${taskA}/shift-dates`,
      headers: authHeader,
      payload: {
        newStartAt: '2026-12-03T00:00:00Z',
        newDueAt: '2026-12-05T00:00:00Z',
        shiftMode: 'MAINTAIN_BUFFER',
      },
    });
    expect(shiftRes.statusCode).toBe(200);
    const shiftData = shiftRes.json<{
      data: {
        rootTaskId: string;
        shiftMode: string;
        shiftedTasks: Array<{ taskId: string; newStartAt: string | null; newDueAt: string | null }>;
      };
    }>().data;
    expect(shiftData.rootTaskId).toBe(taskA);
    expect(shiftData.shiftedTasks).toHaveLength(4);
    const shiftedD = shiftData.shiftedTasks.find((s) => s.taskId === taskD);
    expect(shiftedD?.newStartAt).toBe('2026-12-11T00:00:00.000Z');
    expect(shiftedD?.newDueAt).toBe('2026-12-12T00:00:00.000Z');
  });
});
