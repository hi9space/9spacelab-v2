import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { SpaceService } from '../../spaces/space.service.js';
import { getAuthContext } from '../plugins/auth.plugin.js';

const numericId = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

const createSpaceSchema = z.object({
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullable().optional(),
  isPublic: z.boolean().optional().default(false),
});

const updateSpaceSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(5000).nullable().optional(),
    isPublic: z.boolean().optional(),
  })
  .refine(
    (d) => d.name !== undefined || d.description !== undefined || d.isPublic !== undefined,
    { message: 'Cần cung cấp ít nhất 1 trường để cập nhật Space.' },
  );

const saveGraphSchema = z.object({
  nodes: z.array(
    z.object({
      nodeId: z.string().trim().min(1).max(255),
      type: z.string().trim().min(1).max(255),
      positionX: z.number().finite(),
      positionY: z.number().finite(),
      data: z.record(z.string(), z.unknown()).nullable().optional(),
    }),
  ),
  edges: z.array(
    z.object({
      edgeId: z.string().trim().min(1).max(255),
      sourceNodeId: z.string().trim().min(1).max(255),
      targetNodeId: z.string().trim().min(1).max(255),
      sourceHandle: z.string().max(255).nullable().optional(),
      targetHandle: z.string().max(255).nullable().optional(),
    }),
  ),
});

export function registerSpaceRoutes(
  app: FastifyInstance,
  deps: { spaceService: SpaceService; requireAuth: preHandlerHookHandler },
): void {
  const { spaceService, requireAuth } = deps;

  app.get('/api/v2/spaces', { preHandler: [requireAuth] }, async (request, reply) => {
    const { user } = getAuthContext(request);
    const spaces = await spaceService.listSpaces(user);
    return reply.status(200).send({ ok: true, data: { spaces } });
  });

  app.post('/api/v2/spaces', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = createSpaceSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const space = await spaceService.createSpace(
      {
        name: body.name,
        isPublic: body.isPublic,
        ...(body.description !== undefined ? { description: body.description } : {}),
      },
      user,
    );
    return reply.status(201).send({ ok: true, data: space });
  });

  app.get('/api/v2/spaces/:spaceId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { spaceId } = z.object({ spaceId: numericId }).parse(request.params);
    const { user } = getAuthContext(request);
    const detail = await spaceService.getSpaceDetail(spaceId, user);
    return reply.status(200).send({ ok: true, data: detail });
  });

  app.patch('/api/v2/spaces/:spaceId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { spaceId } = z.object({ spaceId: numericId }).parse(request.params);
    const body = updateSpaceSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const space = await spaceService.updateSpace(
      spaceId,
      {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.isPublic !== undefined ? { isPublic: body.isPublic } : {}),
      },
      user,
    );
    return reply.status(200).send({ ok: true, data: space });
  });

  app.delete('/api/v2/spaces/:spaceId', { preHandler: [requireAuth] }, async (request, reply) => {
    const { spaceId } = z.object({ spaceId: numericId }).parse(request.params);
    const { user } = getAuthContext(request);
    const result = await spaceService.deleteSpace(spaceId, user);
    return reply.status(200).send({ ok: true, data: result });
  });

  app.put('/api/v2/spaces/:spaceId/graph', { preHandler: [requireAuth] }, async (request, reply) => {
    const { spaceId } = z.object({ spaceId: numericId }).parse(request.params);
    const body = saveGraphSchema.parse(request.body);
    const { user } = getAuthContext(request);
    const result = await spaceService.saveSpaceGraph(
      spaceId,
      {
        nodes: body.nodes.map((n) => ({
          nodeId: n.nodeId,
          type: n.type,
          positionX: n.positionX,
          positionY: n.positionY,
          ...(n.data !== undefined ? { data: n.data } : {}),
        })),
        edges: body.edges.map((e) => ({
          edgeId: e.edgeId,
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          ...(e.sourceHandle !== undefined ? { sourceHandle: e.sourceHandle } : {}),
          ...(e.targetHandle !== undefined ? { targetHandle: e.targetHandle } : {}),
        })),
      },
      user,
    );
    return reply.status(200).send({ ok: true, data: result });
  });

  app.post(
    '/api/v2/spaces/:spaceId/validate-dag',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { spaceId } = z.object({ spaceId: numericId }).parse(request.params);
      const { user } = getAuthContext(request);
      const result = await spaceService.validateSpaceDag(spaceId, user);
      return reply.status(200).send({ ok: true, data: result });
    },
  );
}
