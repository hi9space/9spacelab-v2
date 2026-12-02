export type AuthSource = 'bearer' | 'cookie' | 'bridge';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  accountGroup: string;
  roles: string[];
  workspaceId: string;
}

export interface AuthContext {
  user: AuthenticatedUser;
  sessionId: string | null;
  source: AuthSource;
}

export interface AuthConfig {
  jwtSecret: string;
  bridgeSecret?: string;
  cookieName: string;
  sessionTtlSeconds: number;
}
