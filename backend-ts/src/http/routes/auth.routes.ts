import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../../auth/auth.service.js';
import type { AuthConfig } from '../../auth/types.js';
import { getAuthContext } from '../plugins/auth.plugin.js';

const loginSchema = z
  .object({
    login: z.string().trim().min(1).optional(),
    email: z.string().trim().min(1).optional(),
    phone: z.string().trim().min(1).optional(),
    password: z.string().min(1),
    workspaceId: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).optional(),
  })
  .refine((data) => Boolean(data.login ?? data.email ?? data.phone), {
    message: 'Cần cung cấp login (email hoặc số điện thoại).',
    path: ['login'],
  });

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    authService: AuthService;
    authConfig: AuthConfig;
    requireAuth: preHandlerHookHandler;
  },
): void {
  const { authService, authConfig, requireAuth } = deps;

  app.post('/api/v2/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const identifier = (body.login ?? body.email ?? body.phone)!;

    const result = await authService.login({
      login: identifier,
      password: body.password,
      workspaceId: body.workspaceId ?? '1',
      ipAddress: request.ip,
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null,
    });

    reply.setCookie(authConfig.cookieName, result.accessToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      expires: result.expiresAt,
    });

    return reply.status(200).send({
      ok: true,
      data: {
        accessToken: result.accessToken,
        tokenType: 'Bearer',
        expiresAt: result.expiresAt.toISOString(),
        sessionId: result.sessionId,
        user: result.user,
      },
    });
  });

  app.post('/api/v2/auth/logout', { preHandler: [requireAuth] }, async (request, reply) => {
    const ctx = getAuthContext(request);
    await authService.logout(ctx.sessionId);
    reply.clearCookie(authConfig.cookieName, { path: '/' });

    return reply.status(200).send({
      ok: true,
      message: 'Đã đăng xuất thành công.',
    });
  });

  app.get('/api/v2/auth/me', { preHandler: [requireAuth] }, async (request, reply) => {
    const ctx = getAuthContext(request);
    return reply.status(200).send({
      ok: true,
      data: {
        user: ctx.user,
        sessionId: ctx.sessionId,
        authSource: ctx.source,
      },
    });
  });
}
