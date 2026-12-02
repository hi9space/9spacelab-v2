import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import { AuthService } from '../auth/auth.service.js';
import { RbacService } from '../auth/rbac.service.js';
import type { AuthConfig } from '../auth/types.js';
import { CyclicDependencyError, DomainError } from '../common/errors.js';
import { PgTransactionRunner } from '../db/pool.js';
import { DependencyGraphService } from '../dependencies/dependency-graph.service.js';
import { OrderingService } from '../ordering/ordering.service.js';
import { PlanService } from '../plans/plan.service.js';
import {
  OutboxDispatcherService,
  type OutboxDispatcherOptions,
} from '../outbox/outbox-dispatcher.service.js';
import { RealtimeHub } from '../realtime/realtime-hub.js';
import { SpaceService } from '../spaces/space.service.js';
import { createRequireAuth } from './plugins/auth.plugin.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerPlanRoutes } from './routes/plan.routes.js';
import { registerRealtimeRoutes } from './routes/realtime.routes.js';
import { registerSpaceRoutes } from './routes/space.routes.js';
import { registerWorkGraphRoutes } from './routes/work-graph.routes.js';

export interface BuildHttpAppOptions {
  pool: Pool;
  authConfig: AuthConfig;
  logger?: boolean;
  enableOutboxWorker?: boolean;
  outboxOptions?: Partial<Omit<OutboxDispatcherOptions, 'pool' | 'eventBus'>>;
  wsHeartbeatIntervalMs?: number;
}

export async function buildHttpApp(options: BuildHttpAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  await app.register(cookie);
  await app.register(websocket);

  const txRunner = new PgTransactionRunner(options.pool);
  const orderingService = new OrderingService(txRunner);
  const dependencyService = new DependencyGraphService(txRunner);
  const authService = new AuthService(options.pool, options.authConfig);
  const rbac = new RbacService(options.pool);
  const requireAuth = createRequireAuth(authService, options.authConfig);
  const realtimeHub = new RealtimeHub();
  const planService = new PlanService(options.pool, txRunner, rbac, orderingService);
  const spaceService = new SpaceService(options.pool, txRunner, rbac);

  const outboxDispatcher = options.enableOutboxWorker
    ? new OutboxDispatcherService({
        pool: options.pool,
        eventBus: realtimeHub,
        ...(options.outboxOptions ?? {}),
      })
    : null;

  app.addHook('onReady', async () => {
    if (outboxDispatcher) {
      await outboxDispatcher.start();
    }
  });

  app.addHook('preClose', async () => {
    realtimeHub.closeAll();
  });

  app.addHook('onClose', async () => {
    realtimeHub.closeAll();
    if (outboxDispatcher) {
      await outboxDispatcher.stop();
    }
  });

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      return reply.status(422).send({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu đầu vào không hợp lệ.',
          issues: err.issues,
        },
      });
    }

    if (err instanceof CyclicDependencyError) {
      return reply.status(err.statusCode).send({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          cyclePath: err.cyclePath,
        },
      });
    }

    if (err instanceof DomainError) {
      return reply.status(err.statusCode).send({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ?? {}),
        },
      });
    }

    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    return reply.status(statusCode).send({
      ok: false,
      error: {
        code: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST',
        message: statusCode >= 500 ? 'Lỗi hệ thống nội bộ.' : (err as Error).message,
      },
    });
  });

  app.get('/health', async (_request, reply) => {
    await options.pool.query('SELECT 1');
    return reply.status(200).send({ ok: true, status: 'healthy' });
  });

  registerAuthRoutes(app, {
    authService,
    authConfig: options.authConfig,
    requireAuth,
  });

  registerWorkGraphRoutes(app, {
    pool: options.pool,
    rbac,
    orderingService,
    dependencyService,
    requireAuth,
  });

  registerPlanRoutes(app, {
    planService,
    requireAuth,
  });

  registerSpaceRoutes(app, {
    spaceService,
    requireAuth,
  });

  registerRealtimeRoutes(app, {
    pool: options.pool,
    authService,
    authConfig: options.authConfig,
    rbac,
    hub: realtimeHub,
    requireAuth,
    ...(options.wsHeartbeatIntervalMs !== undefined
      ? { wsHeartbeatIntervalMs: options.wsHeartbeatIntervalMs }
      : {}),
  });

  return app;
}
