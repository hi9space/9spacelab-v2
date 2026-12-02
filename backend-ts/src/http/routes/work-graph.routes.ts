import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { RbacService } from '../../auth/rbac.service.js';
import { ValidationError } from '../../common/errors.js';
import type { DependencyGraphService } from '../../dependencies/dependency-graph.service.js';
import type { OrderingService } from '../../ordering/ordering.service.js';
import { getAuthContext } from '../plugins/auth.plugin.js';

const numericId = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

const moveTaskParamsSchema = z.object({
  projectId: numericId,
  taskId: numericId,
});

const moveTaskBodySchema = z.object({
  targetSectionId: numericId,
  prevTaskId: numericId.nullable().optional().default(null),
  nextTaskId: numericId.nullable().optional().default(null),
});

const projectIdParamsSchema = z.object({
  projectId: numericId,
});

const taskIdParamsSchema = z.object({
  taskId: numericId,
});

const addDependencyBodySchema = z
  .object({
    blockingTaskId: numericId.optional(),
    blockedTaskId: numericId.optional(),
  })
  .refine((data) => Boolean(data.blockingTaskId ?? data.blockedTaskId), {
    message: 'Cần truyền blockingTaskId hoặc blockedTaskId.',
  });

const deleteDependencyParamsSchema = z.object({
  taskId: numericId,
  otherTaskId: numericId,
});

const deleteDependencyQuerySchema = z.object({
  direction: z.enum(['blocked_by', 'blocking']).optional().default('blocking'),
});

const shiftDatesBodySchema = z.object({
  newStartAt: z.string().datetime({ offset: true }).nullable(),
  newDueAt: z.string().datetime({ offset: true }).nullable(),
  shiftMode: z.enum(['MAINTAIN_BUFFER', 'CONSUME_BUFFER']),
});

const createTaskBodySchema = z.object({
  title: z.string().trim().min(1).max(255),
  sectionId: numericId.optional(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional().default('Medium'),
  startAt: z.string().datetime({ offset: true }).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const sectionParamsSchema = z.object({
  projectId: numericId,
  sectionId: numericId,
});

const createSectionBodySchema = z.object({
  name: z.string().trim().min(1).max(150),
  isDone: z.boolean().optional().default(false),
});

const renameSectionBodySchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),
    isDone: z.boolean().optional(),
  })
  .refine((data) => data.name !== undefined || data.isDone !== undefined, {
    message: 'Cần cung cấp name hoặc isDone để cập nhật cột.',
  });

const moveSectionBodySchema = z.object({
  prevSectionId: numericId.nullable().optional().default(null),
  nextSectionId: numericId.nullable().optional().default(null),
});

const updateTaskBodySchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(10000).nullable().optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
    assigneeId: numericId.nullable().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.priority !== undefined ||
      data.assigneeId !== undefined,
    { message: 'Cần truyền ít nhất một trường để cập nhật task.' },
  );

export function registerWorkGraphRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    rbac: RbacService;
    orderingService: OrderingService;
    dependencyService: DependencyGraphService;
    requireAuth: preHandlerHookHandler;
  },
): void {
  const { pool, rbac, orderingService, dependencyService, requireAuth } = deps;

  /**
   * Danh sách các dự án mà user có quyền xem trong workspace.
   */
  app.get('/api/v2/projects', { preHandler: [requireAuth] }, async (request, reply) => {
    const { user } = getAuthContext(request);
    const isAdmin = rbac.isAdmin(user);

    const res = isAdmin
      ? await pool.query<{
          id: string;
          name: string;
          color: string;
          status: string;
          owner_id: string;
          member_role: string;
          task_count: number;
        }>(
          `SELECT p.id::text AS id,
                  p.name,
                  p.color,
                  p.status,
                  p.owner_id::text AS owner_id,
                  CASE WHEN p.owner_id = $2 THEN 'owner' ELSE 'admin' END AS member_role,
                  COUNT(DISTINCT pt.task_id)::int AS task_count
           FROM projects p
           LEFT JOIN project_tasks pt ON pt.project_id = p.id AND pt.workspace_id = p.workspace_id
           WHERE p.workspace_id = $1
           GROUP BY p.id
           ORDER BY p.id DESC`,
          [user.workspaceId, user.id],
        )
      : await pool.query<{
          id: string;
          name: string;
          color: string;
          status: string;
          owner_id: string;
          member_role: string;
          task_count: number;
        }>(
          `SELECT p.id::text AS id,
                  p.name,
                  p.color,
                  p.status,
                  p.owner_id::text AS owner_id,
                  CASE WHEN p.owner_id = $2 THEN 'owner' ELSE pm.role END AS member_role,
                  COUNT(DISTINCT pt.task_id)::int AS task_count
           FROM projects p
           LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $2
           LEFT JOIN project_tasks pt ON pt.project_id = p.id AND pt.workspace_id = p.workspace_id
           WHERE p.workspace_id = $1
             AND (p.owner_id = $2 OR pm.user_id IS NOT NULL)
           GROUP BY p.id, pm.role
           ORDER BY p.id DESC`,
          [user.workspaceId, user.id],
        );

    return reply.status(200).send({
      ok: true,
      data: {
        projects: res.rows,
      },
    });
  });

  /**
   * Lấy board/list tasks của project đã sắp xếp chuẩn Lexorank COLLATE "C".
   */
  app.get('/api/v2/projects/:projectId/board', { preHandler: [requireAuth] }, async (request, reply) => {
    const { projectId } = projectIdParamsSchema.parse(request.params);
    const { user } = getAuthContext(request);
    await rbac.assertCanAccessProject(user, projectId);
    const canEdit = await rbac.canEditProjectContent(user, projectId);

    const projectRes = await pool.query<{
      id: string;
      name: string;
      color: string;
      status: string;
      owner_id: string;
    }>(
      `SELECT id::text AS id, name, color, status, owner_id::text AS owner_id
       FROM projects
       WHERE id = $1 AND workspace_id = $2
       LIMIT 1`,
      [projectId, user.workspaceId],
    );

    const sectionsRes = await pool.query<{
      id: string;
      name: string;
      rank: string;
      is_done: boolean;
    }>(
      `SELECT id::text AS id, name, rank, is_done
       FROM sections
       WHERE workspace_id = $1 AND project_id = $2
       ORDER BY rank COLLATE "C" ASC, id ASC`,
      [user.workspaceId, projectId],
    );

    const tasksRes = await pool.query<{
      task_id: string;
      section_id: string;
      rank: string;
      is_primary: boolean;
      title: string;
      description: string | null;
      status: string;
      priority: string;
      start_at: Date | null;
      due_at: Date | null;
      assignee_id: string | null;
      assignee_name: string | null;
    }>(
      `SELECT pt.task_id::text AS task_id,
              pt.section_id::text AS section_id,
              pt.rank,
              pt.is_primary,
              t.title,
              t.description,
              t.status,
              t.priority,
              t.start_at,
              t.due_at,
              t.assignee_id::text AS assignee_id,
              u.name AS assignee_name
       FROM project_tasks pt
       JOIN tasks t ON t.id = pt.task_id AND t.deleted_at IS NULL
       LEFT JOIN users u ON u.id = t.assignee_id
       WHERE pt.workspace_id = $1 AND pt.project_id = $2
       ORDER BY pt.section_id ASC, pt.rank COLLATE "C" ASC, pt.id ASC`,
      [user.workspaceId, projectId],
    );

    const [depsRes, membersRes] = await Promise.all([
      pool.query<{
        id: string;
        blocking_task_id: string;
        blocked_task_id: string;
      }>(
        `SELECT td.id::text AS id,
                td.blocking_task_id::text AS blocking_task_id,
                td.blocked_task_id::text AS blocked_task_id
         FROM task_dependencies td
         JOIN project_tasks pt_a
           ON pt_a.workspace_id = td.workspace_id
          AND pt_a.project_id = $2
          AND pt_a.task_id = td.blocking_task_id
         JOIN tasks t_a ON t_a.id = pt_a.task_id AND t_a.deleted_at IS NULL
         JOIN project_tasks pt_b
           ON pt_b.workspace_id = td.workspace_id
          AND pt_b.project_id = $2
          AND pt_b.task_id = td.blocked_task_id
         JOIN tasks t_b ON t_b.id = pt_b.task_id AND t_b.deleted_at IS NULL
         WHERE td.workspace_id = $1
         ORDER BY td.id ASC`,
        [user.workspaceId, projectId],
      ),
      pool.query<{
        id: string;
        name: string;
        email: string | null;
        role: string;
      }>(
        `SELECT DISTINCT u.id::text AS id, u.name, u.email, m.role
         FROM (
           SELECT p.owner_id AS user_id, 'owner'::text AS role
           FROM projects p
           WHERE p.id = $1 AND p.workspace_id = $2
           UNION
           SELECT pm.user_id, pm.role::text AS role
           FROM project_members pm
           WHERE pm.project_id = $1
         ) AS m
         JOIN users u ON u.id = m.user_id
         ORDER BY u.name ASC`,
        [projectId, user.workspaceId],
      ),
    ]);

    return reply.status(200).send({
      ok: true,
      data: {
        projectId,
        project: projectRes.rows[0] ?? null,
        canEdit,
        sections: sectionsRes.rows,
        tasks: tasksRes.rows,
        dependencies: depsRes.rows,
        members: membersRes.rows,
      },
    });
  });

  /**
   * Di chuyển task O(1) theo Lexorank trong project.
   */
  app.post(
    '/api/v2/projects/:projectId/tasks/:taskId/move',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { projectId, taskId } = moveTaskParamsSchema.parse(request.params);
      const body = moveTaskBodySchema.parse(request.body);
      const { user } = getAuthContext(request);

      await rbac.assertCanEditProjectContent(user, projectId);

      const result = await orderingService.moveTaskInProject({
        workspaceId: user.workspaceId,
        projectId,
        taskId,
        targetSectionId: body.targetSectionId,
        prevTaskId: body.prevTaskId,
        nextTaskId: body.nextTaskId,
        actorId: user.id,
      });

      return reply.status(200).send({
        ok: true,
        data: result,
      });
    },
  );

  /**
   * Lấy danh sách task chặn (`blocking`) và task bị chặn (`blocked`).
   */
  app.get('/api/v2/tasks/:taskId/dependencies', { preHandler: [requireAuth] }, async (request, reply) => {
    const { taskId } = taskIdParamsSchema.parse(request.params);
    const { user } = getAuthContext(request);
    await rbac.assertCanAccessTask(user, taskId);

    const [blockingRes, blockedRes] = await Promise.all([
      pool.query<{ id: string; title: string; start_at: Date | null; due_at: Date | null }>(
        `SELECT t.id::text AS id, t.title, t.start_at, t.due_at
         FROM task_dependencies td
         JOIN tasks t ON t.id = td.blocking_task_id AND t.deleted_at IS NULL
         WHERE td.workspace_id = $1 AND td.blocked_task_id = $2
         ORDER BY td.id ASC`,
        [user.workspaceId, taskId],
      ),
      pool.query<{ id: string; title: string; start_at: Date | null; due_at: Date | null }>(
        `SELECT t.id::text AS id, t.title, t.start_at, t.due_at
         FROM task_dependencies td
         JOIN tasks t ON t.id = td.blocked_task_id AND t.deleted_at IS NULL
         WHERE td.workspace_id = $1 AND td.blocking_task_id = $2
         ORDER BY td.id ASC`,
        [user.workspaceId, taskId],
      ),
    ]);

    return reply.status(200).send({
      ok: true,
      data: {
        taskId,
        blockedBy: blockingRes.rows,
        blocking: blockedRes.rows,
      },
    });
  });

  /**
   * Thêm cạnh phụ thuộc DAG (an toàn đồng thời + WITH RECURSIVE cycle detection).
   */
  app.post('/api/v2/tasks/:taskId/dependencies', { preHandler: [requireAuth] }, async (request, reply) => {
    const { taskId } = taskIdParamsSchema.parse(request.params);
    const body = addDependencyBodySchema.parse(request.body);
    const { user } = getAuthContext(request);

    let blockingTaskId: string;
    let blockedTaskId: string;
    if (body.blockingTaskId && body.blockedTaskId) {
      if (body.blockingTaskId !== taskId && body.blockedTaskId !== taskId) {
        throw new ValidationError('taskId trên URL phải khớp với blockingTaskId hoặc blockedTaskId.');
      }
      blockingTaskId = body.blockingTaskId;
      blockedTaskId = body.blockedTaskId;
    } else if (body.blockingTaskId) {
      blockingTaskId = body.blockingTaskId;
      blockedTaskId = taskId;
    } else {
      blockingTaskId = taskId;
      blockedTaskId = body.blockedTaskId!;
    }

    await rbac.assertCanEditTask(user, taskId);
    const otherTaskId = blockingTaskId === taskId ? blockedTaskId : blockingTaskId;
    if (otherTaskId !== taskId) {
      await rbac.assertCanAccessTask(user, otherTaskId);
    }

    const result = await dependencyService.addDependency({
      workspaceId: user.workspaceId,
      blockingTaskId,
      blockedTaskId,
      actorId: user.id,
    });

    return reply.status(result.alreadyExisted ? 200 : 201).send({
      ok: true,
      data: result,
    });
  });

  /**
   * Gỡ bỏ cạnh phụ thuộc DAG.
   */
  app.delete(
    '/api/v2/tasks/:taskId/dependencies/:otherTaskId',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { taskId, otherTaskId } = deleteDependencyParamsSchema.parse(request.params);
      const { direction } = deleteDependencyQuerySchema.parse(request.query);
      const { user } = getAuthContext(request);

      await rbac.assertCanEditTask(user, taskId);

      const blockingTaskId = direction === 'blocking' ? taskId : otherTaskId;
      const blockedTaskId = direction === 'blocking' ? otherTaskId : taskId;

      const result = await dependencyService.removeDependency({
        workspaceId: user.workspaceId,
        blockingTaskId,
        blockedTaskId,
        actorId: user.id,
      });

      return reply.status(200).send({
        ok: true,
        data: result,
      });
    },
  );

  /**
   * Cập nhật ngày và dịch chuyển dây chuyền DAG bằng Kahn's Topological Sort.
   */
  app.post('/api/v2/tasks/:taskId/shift-dates', { preHandler: [requireAuth] }, async (request, reply) => {
    const { taskId } = taskIdParamsSchema.parse(request.params);
    const body = shiftDatesBodySchema.parse(request.body);
    const { user } = getAuthContext(request);

    await rbac.assertCanEditTask(user, taskId);

    const result = await dependencyService.shiftTaskDates({
      workspaceId: user.workspaceId,
      taskId,
      newStartAt: body.newStartAt,
      newDueAt: body.newDueAt,
      shiftMode: body.shiftMode,
      actorId: user.id,
    });

    return reply.status(200).send({
      ok: true,
      data: result,
    });
  });

  /**
   * Tạo task mới vào cuối cột của project với Lexorank tự động & Outbox `task.created`.
   */
  app.post('/api/v2/projects/:projectId/tasks', { preHandler: [requireAuth] }, async (request, reply) => {
    const { projectId } = projectIdParamsSchema.parse(request.params);
    const body = createTaskBodySchema.parse(request.body);
    const { user } = getAuthContext(request);

    await rbac.assertCanEditProjectContent(user, projectId);

    const result = await orderingService.createTaskInProject({
      workspaceId: user.workspaceId,
      projectId,
      title: body.title,
      priority: body.priority,
      actorId: user.id,
      ...(body.sectionId !== undefined ? { sectionId: body.sectionId } : {}),
      ...(body.startAt !== undefined ? { startAt: body.startAt } : {}),
      ...(body.dueAt !== undefined ? { dueAt: body.dueAt } : {}),
    });

    return reply.status(201).send({
      ok: true,
      data: result,
    });
  });

  /**
   * Tạo cột (section) mới cho project với Lexorank COLLATE "C".
   */
  app.post('/api/v2/projects/:projectId/sections', { preHandler: [requireAuth] }, async (request, reply) => {
    const { projectId } = projectIdParamsSchema.parse(request.params);
    const body = createSectionBodySchema.parse(request.body);
    const { user } = getAuthContext(request);

    await rbac.assertCanEditProjectContent(user, projectId);

    const section = await orderingService.createSectionInProject({
      workspaceId: user.workspaceId,
      projectId,
      name: body.name,
      isDone: body.isDone,
      actorId: user.id,
    });

    return reply.status(201).send({
      ok: true,
      data: section,
    });
  });

  /**
   * Đổi tên hoặc trạng thái isDone của cột (section).
   */
  app.patch(
    '/api/v2/projects/:projectId/sections/:sectionId',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { projectId, sectionId } = sectionParamsSchema.parse(request.params);
      const body = renameSectionBodySchema.parse(request.body);
      const { user } = getAuthContext(request);

      await rbac.assertCanEditProjectContent(user, projectId);

      const section = await orderingService.renameSectionInProject({
        workspaceId: user.workspaceId,
        projectId,
        sectionId,
        actorId: user.id,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.isDone !== undefined ? { isDone: body.isDone } : {}),
      });

      return reply.status(200).send({
        ok: true,
        data: section,
      });
    },
  );

  /**
   * Sắp xếp lại vị trí cột (section) theo Lexorank O(1).
   */
  app.post(
    '/api/v2/projects/:projectId/sections/:sectionId/move',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { projectId, sectionId } = sectionParamsSchema.parse(request.params);
      const body = moveSectionBodySchema.parse(request.body);
      const { user } = getAuthContext(request);

      await rbac.assertCanEditProjectContent(user, projectId);

      const result = await orderingService.moveSectionInProject({
        workspaceId: user.workspaceId,
        projectId,
        sectionId,
        prevSectionId: body.prevSectionId,
        nextSectionId: body.nextSectionId,
        actorId: user.id,
      });

      return reply.status(200).send({
        ok: true,
        data: result,
      });
    },
  );

  /**
   * Cập nhật thông tin chi tiết của task (`title`, `description`, `priority`, `assigneeId`).
   */
  app.patch('/api/v2/tasks/:taskId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { taskId } = taskIdParamsSchema.parse(request.params);
    const body = updateTaskBodySchema.parse(request.body);
    const { user } = getAuthContext(request);

    await rbac.assertCanEditTask(user, taskId);

    const result = await orderingService.updateTaskDetails({
      workspaceId: user.workspaceId,
      taskId,
      actorId: user.id,
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
      ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
    });

    return reply.status(200).send({
      ok: true,
      data: result,
    });
  });

  /**
   * Xóa mềm task (`deleted_at = NOW()`) & dọn cạnh phụ thuộc DAG.
   */
  app.delete('/api/v2/tasks/:taskId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { taskId } = taskIdParamsSchema.parse(request.params);
    const { user } = getAuthContext(request);

    await rbac.assertCanEditTask(user, taskId);

    const result = await orderingService.softDeleteTask({
      workspaceId: user.workspaceId,
      taskId,
      actorId: user.id,
    });

    return reply.status(200).send({
      ok: true,
      data: result,
    });
  });
}
