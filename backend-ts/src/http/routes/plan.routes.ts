import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { PlanService } from '../../plans/plan.service.js';
import { getAuthContext } from '../plugins/auth.plugin.js';

const numericId = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

const createPlanSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(2000).nullable().optional(),
  color: z.string().trim().max(20).optional(),
});

const updatePlanSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(2000).nullable().optional(),
    color: z.string().trim().max(20).optional(),
  })
  .refine((d) => d.title !== undefined || d.description !== undefined || d.color !== undefined, {
    message: 'Cần cung cấp ít nhất 1 trường để cập nhật Plan.',
  });

const addPlanTaskSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullable().optional(),
  assigneeId: numericId.nullable().optional(),
  projectId: numericId.nullable().optional(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const approvePlanTaskBodySchema = z
  .object({
    projectId: numericId.optional(),
    sectionId: numericId.optional(),
  })
  .optional()
  .default({});

export function registerPlanRoutes(
  app: FastifyInstance,
  deps: { planService: PlanService; requireAuth: preHandlerHookHandler },
): void {
  const { planService, requireAuth } = deps;

  app.get('/api/v2/plans', { preHandler: [requireAuth] }, async (_request, reply) => {
    const plans = await planService.listPlans();
    return reply.status(200).send({ ok: true, data: { plans } });
  });

  app.post('/api/v2/plans', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = createPlanSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const plan = await planService.createPlan({
      title: body.title,
      creatorId: user.id,
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.color !== undefined ? { color: body.color } : {}),
    });
    return reply.status(201).send({ ok: true, data: plan });
  });

  app.get('/api/v2/plans/:planId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { planId } = z.object({ planId: numericId }).parse(request.params);
    const detail = await planService.getPlanDetail(planId);
    return reply.status(200).send({ ok: true, data: detail });
  });

  app.patch('/api/v2/plans/:planId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { planId } = z.object({ planId: numericId }).parse(request.params);
    const body = updatePlanSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const updated = await planService.updatePlan(
      planId,
      {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.color !== undefined ? { color: body.color } : {}),
      },
      user,
    );
    return reply.status(200).send({ ok: true, data: updated });
  });

  app.delete('/api/v2/plans/:planId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { planId } = z.object({ planId: numericId }).parse(request.params);
    const { user } = getAuthContext(request);
    const result = await planService.deletePlan(planId, user);
    return reply.status(200).send({ ok: true, data: result });
  });

  app.post('/api/v2/plans/:planId/share', { preHandler: [requireAuth] }, async (request, reply) => {
    const { planId } = z.object({ planId: numericId }).parse(request.params);
    const { user } = getAuthContext(request);
    const result = await planService.generateShareToken(planId, user);
    return reply.status(200).send({ ok: true, data: result });
  });

  app.get('/api/v2/public/plans/:shareToken', async (request, reply) => {
    const { shareToken } = z.object({ shareToken: z.string().min(8).max(64) }).parse(request.params);
    const detail = await planService.getPlanByShareToken(shareToken);
    return reply.status(200).send({ ok: true, data: detail });
  });

  app.post('/api/v2/plans/:planId/tasks', { preHandler: [requireAuth] }, async (request, reply) => {
    const { planId } = z.object({ planId: numericId }).parse(request.params);
    const body = addPlanTaskSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const item = await planService.addPlanTask(
      planId,
      {
        title: body.title,
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
        ...(body.startDate !== undefined ? { startDate: body.startDate } : {}),
        ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      },
      user,
    );
    return reply.status(201).send({ ok: true, data: item });
  });

  app.delete(
    '/api/v2/plans/:planId/tasks/:planTaskId',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { planId, planTaskId } = z
        .object({ planId: numericId, planTaskId: numericId })
        .parse(request.params);
      const { user } = getAuthContext(request);
      const result = await planService.deletePlanTask(planId, planTaskId, user);
      return reply.status(200).send({ ok: true, data: result });
    },
  );

  app.post(
    '/api/v2/plans/:planId/tasks/:planTaskId/approve',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { planId, planTaskId } = z
        .object({ planId: numericId, planTaskId: numericId })
        .parse(request.params);
      const body = approvePlanTaskBodySchema.parse(request.body);
      const { user } = getAuthContext(request);

      const result = await planService.approvePlanTask({
        planId,
        planTaskId,
        actor: user,
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.sectionId !== undefined ? { sectionId: body.sectionId } : {}),
      });
      return reply.status(201).send({ ok: true, data: result });
    },
  );
}
