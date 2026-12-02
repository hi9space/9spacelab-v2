import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

describe('Plans & Spaces Wave 1A Integration Tests', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let projectId: string;
  let secTodoId: string;
  let ownerCookie: string;
  let memberCookie: string;
  let viewerCookie: string;
  let ownerId: string;
  let memberId: string;
  let viewerId: string;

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
    projectId = base.projectId;
    secTodoId = base.sectionIds[0]!;
    ownerId = base.userId;

    const fastPhpBcrypt = (await hashPassword('Secret123!', 4)).replace(/^\$2b\$/, '$2y$');

    const ownerRes = await pool.query<{ id: string }>(
      `INSERT INTO users (name, email, phone, password, role, account_group, is_active, status)
       VALUES ('Project Owner', 'owner@9space.test', '0900000001', $1, 'member', 'customer', TRUE, 'active')
       RETURNING id::text AS id`,
      [fastPhpBcrypt],
    );
    ownerId = ownerRes.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = 'owner'`,
      [projectId, ownerId],
    );

    const memberRes = await pool.query<{ id: string }>(
      `INSERT INTO users (name, email, phone, password, role, account_group, is_active, status)
       VALUES ('Member User', 'member@9space.test', '0900000002', $1, 'member', 'customer', TRUE, 'active')
       RETURNING id::text AS id`,
      [fastPhpBcrypt],
    );
    memberId = memberRes.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'member')`,
      [projectId, memberId],
    );

    const viewerRes = await pool.query<{ id: string }>(
      `INSERT INTO users (name, email, phone, password, role, account_group, is_active, status)
       VALUES ('Viewer User', 'viewer@9space.test', '0900000003', $1, 'member', 'customer', TRUE, 'active')
       RETURNING id::text AS id`,
      [fastPhpBcrypt],
    );
    viewerId = viewerRes.rows[0]!.id;
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'viewer')`,
      [projectId, viewerId],
    );

    const login = async (email: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v2/auth/login',
        payload: { login: email, password: 'Secret123!' },
      });
      expect(res.statusCode).toBe(200);
      return extractCookiePair(res.headers['set-cookie']);
    };

    ownerCookie = await login('owner@9space.test');
    memberCookie = await login('member@9space.test');
    viewerCookie = await login('viewer@9space.test');
  });

  describe('Plans API', () => {
    it('supports full Plan CRUD, share token + public read, and enforces creator/admin RBAC', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v2/plans',
        headers: { cookie: ownerCookie },
        payload: { title: 'Q4 Launch Plan', description: 'Milestone roadmap', color: '#4f46e5' },
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json().data;
      expect(created.title).toBe('Q4 Launch Plan');
      expect(created.creator_id).toBe(ownerId);

      const listRes = await app.inject({
        method: 'GET',
        url: '/api/v2/plans',
        headers: { cookie: memberCookie },
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().data.plans).toHaveLength(1);

      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/v2/plans/${created.id}`,
        headers: { cookie: memberCookie },
      });
      expect(detailRes.statusCode).toBe(200);
      expect(detailRes.json().data.plan.id).toBe(created.id);
      expect(detailRes.json().data.items).toEqual([]);

      // Non-creator member cannot update or delete
      const forbiddenPatch = await app.inject({
        method: 'PATCH',
        url: `/api/v2/plans/${created.id}`,
        headers: { cookie: memberCookie },
        payload: { title: 'Hijacked Plan' },
      });
      expect(forbiddenPatch.statusCode).toBe(403);

      const forbiddenDelete = await app.inject({
        method: 'DELETE',
        url: `/api/v2/plans/${created.id}`,
        headers: { cookie: memberCookie },
      });
      expect(forbiddenDelete.statusCode).toBe(403);

      // Creator updates plan
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/v2/plans/${created.id}`,
        headers: { cookie: ownerCookie },
        payload: { title: 'Q4 Launch Plan v2', color: '#059669' },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().data.title).toBe('Q4 Launch Plan v2');
      expect(patchRes.json().data.color).toBe('#059669');

      // Generate share token and access without authentication
      const shareRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${created.id}/share`,
        headers: { cookie: ownerCookie },
      });
      expect(shareRes.statusCode).toBe(200);
      const shareToken = shareRes.json().data.shareToken as string;
      expect(shareToken.length).toBeGreaterThan(10);

      const publicRes = await app.inject({
        method: 'GET',
        url: `/api/v2/public/plans/${shareToken}`,
      });
      expect(publicRes.statusCode).toBe(200);
      expect(publicRes.json().data.plan.id).toBe(created.id);
      expect(publicRes.json().data.plan.title).toBe('Q4 Launch Plan v2');

      // Creator deletes plan
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v2/plans/${created.id}`,
        headers: { cookie: ownerCookie },
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().data.deleted).toBe(true);
    });

    it('approves plan task into real task with Lexorank + outbox event, rejects duplicate 409, and enforces project RBAC 403', async () => {
      const planRes = await app.inject({
        method: 'POST',
        url: '/api/v2/plans',
        headers: { cookie: ownerCookie },
        payload: { title: 'Sprint Execution Plan' },
      });
      const planId = planRes.json().data.id as string;

      const addTaskRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${planId}/tasks`,
        headers: { cookie: ownerCookie },
        payload: {
          title: 'Setup Production Nginx',
          description: 'Configure reverse proxy',
          assigneeId: memberId,
          projectId,
          priority: 'High',
          startDate: '2026-12-01',
          dueDate: '2026-12-05',
        },
      });
      expect(addTaskRes.statusCode).toBe(201);
      const planTaskId = addTaskRes.json().data.id as string;
      expect(addTaskRes.json().data.status).toBe('draft');

      // Non-creator cannot approve
      const nonCreatorApprove = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${planId}/tasks/${planTaskId}/approve`,
        headers: { cookie: memberCookie },
        payload: { projectId, sectionId: secTodoId },
      });
      expect(nonCreatorApprove.statusCode).toBe(403);

      // Creator who is only a viewer on target project gets 403
      const viewerPlanRes = await app.inject({
        method: 'POST',
        url: '/api/v2/plans',
        headers: { cookie: viewerCookie },
        payload: { title: 'Viewer Plan' },
      });
      const viewerPlanId = viewerPlanRes.json().data.id as string;
      const viewerTaskRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${viewerPlanId}/tasks`,
        headers: { cookie: viewerCookie },
        payload: { title: 'Unauthorized Task', projectId },
      });
      const viewerPlanTaskId = viewerTaskRes.json().data.id as string;
      const viewerApproveRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${viewerPlanId}/tasks/${viewerPlanTaskId}/approve`,
        headers: { cookie: viewerCookie },
        payload: { projectId },
      });
      expect(viewerApproveRes.statusCode).toBe(403);

      // Creator (also project owner) approves task
      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${planId}/tasks/${planTaskId}/approve`,
        headers: { cookie: ownerCookie },
        payload: { projectId, sectionId: secTodoId },
      });
      expect(approveRes.statusCode).toBe(201);
      const approvedData = approveRes.json().data;
      expect(approvedData.planTaskId).toBe(planTaskId);
      expect(approvedData.projectId).toBe(projectId);
      expect(approvedData.sectionId).toBe(secTodoId);
      expect(typeof approvedData.rank).toBe('string');
      expect(approvedData.rank.length).toBeGreaterThan(0);

      // Verify outbox event created for task.created
      const outboxRes = await pool.query<{ event_type: string; aggregate_id: string }>(
        `SELECT event_type, aggregate_id::text AS aggregate_id
         FROM outbox_events
         WHERE event_type = 'task.created' AND aggregate_id = $1`,
        [approvedData.taskId],
      );
      expect(outboxRes.rows).toHaveLength(1);

      // Verify task appears on project board
      const boardRes = await app.inject({
        method: 'GET',
        url: `/api/v2/projects/${projectId}/board`,
        headers: { cookie: ownerCookie },
      });
      expect(boardRes.statusCode).toBe(200);
      const boardTasks = boardRes.json().data.tasks as Array<{ task_id: string; title: string; section_id: string }>;
      expect(boardTasks.some((t) => t.task_id === approvedData.taskId && t.title === 'Setup Production Nginx' && t.section_id === secTodoId)).toBe(true);

      // Duplicate approve returns 409 ALREADY_APPROVED
      const dupApproveRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${planId}/tasks/${planTaskId}/approve`,
        headers: { cookie: ownerCookie },
        payload: { projectId, sectionId: secTodoId },
      });
      expect(dupApproveRes.statusCode).toBe(409);
      expect(dupApproveRes.json().error.code).toBe('ALREADY_APPROVED');

      // Delete a draft plan task
      const draftTaskRes = await app.inject({
        method: 'POST',
        url: `/api/v2/plans/${planId}/tasks`,
        headers: { cookie: ownerCookie },
        payload: { title: 'Temporary Draft' },
      });
      const delTaskRes = await app.inject({
        method: 'DELETE',
        url: `/api/v2/plans/${planId}/tasks/${draftTaskRes.json().data.id}`,
        headers: { cookie: ownerCookie },
      });
      expect(delTaskRes.statusCode).toBe(200);
      expect(delTaskRes.json().data.deleted).toBe(true);
    });
  });

  describe('Spaces API', () => {
    it('supports Space CRUD, enforces private 403 vs public 200 visibility, atomic graph save, and DAG validation', async () => {
      // Create private space by owner
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v2/spaces',
        headers: { cookie: ownerCookie },
        payload: { name: 'Private Workflow Space', description: 'Internal DAG', isPublic: false },
      });
      expect(createRes.statusCode).toBe(201);
      const spaceId = createRes.json().data.id as string;

      // Member cannot see private space in list or detail
      const memberListPrivate = await app.inject({
        method: 'GET',
        url: '/api/v2/spaces',
        headers: { cookie: memberCookie },
      });
      expect(memberListPrivate.statusCode).toBe(200);
      expect(memberListPrivate.json().data.spaces).toHaveLength(0);

      const memberDetailPrivate = await app.inject({
        method: 'GET',
        url: `/api/v2/spaces/${spaceId}`,
        headers: { cookie: memberCookie },
      });
      expect(memberDetailPrivate.statusCode).toBe(403);

      // Owner makes space public -> member can read it, still cannot edit
      const patchPublic = await app.inject({
        method: 'PATCH',
        url: `/api/v2/spaces/${spaceId}`,
        headers: { cookie: ownerCookie },
        payload: { isPublic: true },
      });
      expect(patchPublic.statusCode).toBe(200);
      expect(patchPublic.json().data.is_public).toBe(true);

      const memberDetailPublic = await app.inject({
        method: 'GET',
        url: `/api/v2/spaces/${spaceId}`,
        headers: { cookie: memberCookie },
      });
      expect(memberDetailPublic.statusCode).toBe(200);
      expect(memberDetailPublic.json().data.space.id).toBe(spaceId);

      // Dangling edge rejected with 422
      const badGraphRes = await app.inject({
        method: 'PUT',
        url: `/api/v2/spaces/${spaceId}/graph`,
        headers: { cookie: ownerCookie },
        payload: {
          nodes: [{ nodeId: 'n1', type: 'task', positionX: 10, positionY: 20, data: { label: 'Start' } }],
          edges: [{ edgeId: 'e1', sourceNodeId: 'n1', targetNodeId: 'missing-node' }],
        },
      });
      expect(badGraphRes.statusCode).toBe(422);

      // Valid DAG saved atomically
      const saveDagRes = await app.inject({
        method: 'PUT',
        url: `/api/v2/spaces/${spaceId}/graph`,
        headers: { cookie: ownerCookie },
        payload: {
          nodes: [
            { nodeId: 'n1', type: 'task', positionX: 0, positionY: 0, data: { label: 'Step 1' } },
            { nodeId: 'n2', type: 'task', positionX: 200, positionY: 0, data: { label: 'Step 2' } },
            { nodeId: 'n3', type: 'task', positionX: 400, positionY: 0, data: { label: 'Step 3' } },
          ],
          edges: [
            { edgeId: 'e1', sourceNodeId: 'n1', targetNodeId: 'n2' },
            { edgeId: 'e2', sourceNodeId: 'n2', targetNodeId: 'n3' },
          ],
        },
      });
      expect(saveDagRes.statusCode).toBe(200);
      expect(saveDagRes.json().data).toEqual({ nodeCount: 3, edgeCount: 2 });

      const validateDagRes = await app.inject({
        method: 'POST',
        url: `/api/v2/spaces/${spaceId}/validate-dag`,
        headers: { cookie: ownerCookie },
      });
      expect(validateDagRes.statusCode).toBe(200);
      expect(validateDagRes.json().data).toEqual({
        valid: true,
        hasCycle: false,
        topologicalOrder: ['n1', 'n2', 'n3'],
        cycleNodeIds: [],
      });

      // Save cyclic graph and verify validate-dag detects cycle
      const saveCycleRes = await app.inject({
        method: 'PUT',
        url: `/api/v2/spaces/${spaceId}/graph`,
        headers: { cookie: ownerCookie },
        payload: {
          nodes: [
            { nodeId: 'a', type: 'task', positionX: 0, positionY: 0 },
            { nodeId: 'b', type: 'task', positionX: 100, positionY: 0 },
          ],
          edges: [
            { edgeId: 'e1', sourceNodeId: 'a', targetNodeId: 'b' },
            { edgeId: 'e2', sourceNodeId: 'b', targetNodeId: 'a' },
          ],
        },
      });
      expect(saveCycleRes.statusCode).toBe(200);

      const validateCycleRes = await app.inject({
        method: 'POST',
        url: `/api/v2/spaces/${spaceId}/validate-dag`,
        headers: { cookie: ownerCookie },
      });
      expect(validateCycleRes.statusCode).toBe(200);
      const cycleData = validateCycleRes.json().data;
      expect(cycleData.valid).toBe(false);
      expect(cycleData.hasCycle).toBe(true);
      expect(cycleData.cycleNodeIds).toEqual(expect.arrayContaining(['a', 'b']));

      // Delete space
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v2/spaces/${spaceId}`,
        headers: { cookie: ownerCookie },
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().data.deleted).toBe(true);
    });
  });
});
