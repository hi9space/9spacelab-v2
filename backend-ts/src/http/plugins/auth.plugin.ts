import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../../auth/auth.service.js';
import type { AuthConfig, AuthContext } from '../../auth/types.js';
import { UnauthorizedError } from '../../common/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    authContext?: AuthContext;
  }
}

export function createRequireAuth(authService: AuthService, config: AuthConfig) {
  return async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const cookieToken = request.cookies?.[config.cookieName];
    const headerVal = (name: string): string | undefined => {
      const v = request.headers[name];
      return typeof v === 'string' ? v : undefined;
    };

    const ctx = await authService.authenticateRequest({
      authorizationHeader: headerVal('authorization'),
      cookieToken,
      bridgeUserId: headerVal('x-bridge-user-id'),
      bridgeWorkspaceId: headerVal('x-bridge-workspace-id'),
      bridgeTimestamp: headerVal('x-bridge-timestamp'),
      bridgeSignature: headerVal('x-bridge-signature'),
    });

    request.authContext = ctx;
  };
}

export function getAuthContext(request: FastifyRequest): AuthContext {
  if (!request.authContext) {
    throw new UnauthorizedError('Chưa xác thực người dùng.', 'UNAUTHENTICATED');
  }
  return request.authContext;
}
