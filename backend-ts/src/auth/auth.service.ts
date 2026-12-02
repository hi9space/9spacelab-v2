import { randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { Pool } from 'pg';
import { ForbiddenError, UnauthorizedError } from '../common/errors.js';
import { verifyBridgeHeaders } from './bridge-hmac.js';
import { verifyLaravelBcrypt } from './password.js';
import type { AuthConfig, AuthContext, AuthenticatedUser } from './types.js';

interface UserRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  password: string;
  role: string;
  account_group: string;
  is_active: boolean;
  status: string;
}

export interface LoginInput {
  login: string;
  password: string;
  workspaceId?: string | number;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface LoginResult {
  accessToken: string;
  expiresAt: Date;
  sessionId: string;
  user: AuthenticatedUser;
}

export class AuthService {
  private readonly jwtKey: Uint8Array;

  constructor(
    private readonly pool: Pool,
    private readonly config: AuthConfig,
  ) {
    if (!config.jwtSecret || config.jwtSecret.length < 16) {
      throw new Error('JWT_SECRET must be at least 16 characters long.');
    }
    this.jwtKey = new TextEncoder().encode(config.jwtSecret);
  }

  /**
   * Đăng nhập tương thích Laravel `LoginRequest`: nhận `phone` hoặc `email` + mật khẩu `$2y$` / `$2b$`.
   * Lưu session vào `auth_sessions` và ký JWT HS256 trả về cho client (Bearer + HttpOnly cookie).
   */
  async login(input: LoginInput): Promise<LoginResult> {
    const loginRaw = input.login.trim();
    const workspaceId = String(input.workspaceId ?? '1');
    if (!loginRaw || !input.password) {
      throw new UnauthorizedError('Thông tin đăng nhập không hợp lệ.', 'INVALID_CREDENTIALS');
    }

    const isEmail = loginRaw.includes('@');
    const userRes = await this.pool.query<UserRow>(
      isEmail
        ? `SELECT id::text AS id, name, email, phone, password, role, account_group, is_active, status
           FROM users
           WHERE LOWER(email) = LOWER($1)
           LIMIT 1`
        : `SELECT id::text AS id, name, email, phone, password, role, account_group, is_active, status
           FROM users
           WHERE phone = $1 OR LOWER(email) = LOWER($1)
           LIMIT 1`,
      [loginRaw],
    );

    const row = userRes.rows[0];
    if (!row) {
      throw new UnauthorizedError('Tài khoản hoặc mật khẩu không đúng.', 'INVALID_CREDENTIALS');
    }

    const passwordOk = await verifyLaravelBcrypt(input.password, row.password);
    if (!passwordOk) {
      throw new UnauthorizedError('Tài khoản hoặc mật khẩu không đúng.', 'INVALID_CREDENTIALS');
    }

    this.assertUserActiveStatus(row);

    const roles = await this.loadUserRoles(row.id, row.role);
    const jti = randomUUID();
    const ttl = this.config.sessionTtlSeconds;
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const sessRes = await this.pool.query<{ id: string }>(
      `INSERT INTO auth_sessions (user_id, workspace_id, token_jti, user_agent, ip_address, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id::text AS id`,
      [row.id, workspaceId, jti, input.userAgent ?? null, input.ipAddress ?? null, expiresAt.toISOString()],
    );
    const sessionId = sessRes.rows[0]!.id;

    const accessToken = await new SignJWT({
      sid: sessionId,
      wid: workspaceId,
      grp: row.account_group,
      roles,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(row.id)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${ttl}s`)
      .sign(this.jwtKey);

    return {
      accessToken,
      expiresAt,
      sessionId,
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        role: row.role,
        accountGroup: row.account_group,
        roles,
        workspaceId,
      },
    };
  }

  /**
   * Thu hồi phiên đăng nhập (logout tức thì).
   */
  async logout(sessionId: string | null): Promise<void> {
    if (!sessionId) return;
    await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`,
      [sessionId],
    );
  }

  /**
   * Xác thực request theo 3 nguồn ưu tiên:
   * 1) `Authorization: Bearer <jwt>`
   * 2) HttpOnly Cookie `<cookieName>`
   * 3) Laravel Auth Bridge HMAC Headers (`x-bridge-user-id`, `x-bridge-timestamp`, `x-bridge-signature`)
   */
  async authenticateRequest(params: {
    authorizationHeader?: string | undefined;
    cookieToken?: string | undefined;
    bridgeUserId?: string | undefined;
    bridgeWorkspaceId?: string | undefined;
    bridgeTimestamp?: string | undefined;
    bridgeSignature?: string | undefined;
  }): Promise<AuthContext> {
    const bearerToken = params.authorizationHeader?.startsWith('Bearer ')
      ? params.authorizationHeader.slice(7).trim()
      : undefined;

    if (bearerToken) {
      return this.verifyJwtAndSession(bearerToken, 'bearer');
    }

    if (params.cookieToken) {
      return this.verifyJwtAndSession(params.cookieToken, 'cookie');
    }

    if (params.bridgeUserId && params.bridgeSignature && params.bridgeTimestamp) {
      const secret = this.config.bridgeSecret;
      const workspaceId = params.bridgeWorkspaceId ?? '1';
      if (
        !secret ||
        !verifyBridgeHeaders(
          {
            userId: params.bridgeUserId,
            workspaceId,
            timestamp: params.bridgeTimestamp,
            signature: params.bridgeSignature,
          },
          secret,
        )
      ) {
        throw new UnauthorizedError('Chữ ký Auth Bridge không hợp lệ hoặc đã hết hạn.', 'INVALID_BRIDGE_SIGNATURE');
      }

      const user = await this.loadActiveUser(params.bridgeUserId, workspaceId);
      return {
        user,
        sessionId: null,
        source: 'bridge',
      };
    }

    throw new UnauthorizedError('Yêu cầu xác thực đăng nhập.', 'UNAUTHENTICATED');
  }

  private async verifyJwtAndSession(
    token: string,
    source: 'bearer' | 'cookie',
  ): Promise<AuthContext> {
    let payload: Record<string, unknown>;
    try {
      const verified = await jwtVerify(token, this.jwtKey, { algorithms: ['HS256'] });
      payload = verified.payload as Record<string, unknown>;
    } catch {
      throw new UnauthorizedError('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.', 'INVALID_TOKEN');
    }

    const userId = typeof payload.sub === 'string' ? payload.sub : null;
    const sessionId = typeof payload.sid === 'string' ? payload.sid : null;
    const jti = typeof payload.jti === 'string' ? payload.jti : null;
    const workspaceId = typeof payload.wid === 'string' ? payload.wid : '1';

    if (!userId || !sessionId || !jti) {
      throw new UnauthorizedError('Token thiếu thông tin phiên.', 'INVALID_TOKEN');
    }

    const sessRes = await this.pool.query<{ id: string }>(
      `SELECT id::text AS id
       FROM auth_sessions
       WHERE id = $1
         AND user_id = $2
         AND token_jti = $3
         AND revoked_at IS NULL
         AND expires_at > NOW()
       LIMIT 1`,
      [sessionId, userId, jti],
    );

    if (!sessRes.rows[0]) {
      throw new UnauthorizedError('Phiên đăng nhập đã bị thu hồi hoặc hết hạn.', 'SESSION_REVOKED');
    }

    const user = await this.loadActiveUser(userId, workspaceId);
    return { user, sessionId, source };
  }

  private async loadActiveUser(userId: string, workspaceId: string): Promise<AuthenticatedUser> {
    const userRes = await this.pool.query<UserRow>(
      `SELECT id::text AS id, name, email, phone, password, role, account_group, is_active, status
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const row = userRes.rows[0];
    if (!row) {
      throw new UnauthorizedError('Không tìm thấy tài khoản.', 'USER_NOT_FOUND');
    }
    this.assertUserActiveStatus(row);
    const roles = await this.loadUserRoles(row.id, row.role);

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      accountGroup: row.account_group,
      roles,
      workspaceId,
    };
  }

  private assertUserActiveStatus(row: UserRow): void {
    const status = row.status ?? (row.is_active ? 'active' : 'pending');
    if (status === 'pending') {
      throw new ForbiddenError('Tài khoản đang chờ quản trị viên phê duyệt.', 'ACCOUNT_PENDING');
    }
    if (status === 'rejected') {
      throw new ForbiddenError('Tài khoản đã bị từ chối.', 'ACCOUNT_REJECTED');
    }
    if (status === 'inactive' || !row.is_active) {
      throw new ForbiddenError('Tài khoản đã bị vô hiệu hóa.', 'ACCOUNT_INACTIVE');
    }
  }

  private async loadUserRoles(userId: string, primaryRole: string): Promise<string[]> {
    const spatieRes = await this.pool.query<{ name: string }>(
      `SELECT r.name
       FROM model_has_roles mhr
       JOIN roles r ON r.id = mhr.role_id
       WHERE mhr.model_id = $1
         AND mhr.model_type IN ('App\\Models\\User', 'user')`,
      [userId],
    );
    const roles = new Set<string>([primaryRole, ...spatieRes.rows.map((r) => r.name)]);
    return Array.from(roles).filter(Boolean);
  }
}
