import 'dotenv/config';
import type { AuthConfig } from './auth/types.js';
import { createPgPool } from './db/pool.js';
import { buildHttpApp } from './http/app.js';

function getRequiredEnv(name: string, fallback?: string): string {
  const val = process.env[name] ?? fallback;
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

async function start(): Promise<void> {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 4000);

  const authConfig: AuthConfig = {
    jwtSecret: getRequiredEnv('JWT_SECRET'),
    cookieName: process.env.AUTH_COOKIE_NAME ?? 'ninespace_v2_token',
    sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS ?? 60 * 60 * 24 * 7),
    ...(process.env.AUTH_BRIDGE_SECRET ? { bridgeSecret: process.env.AUTH_BRIDGE_SECRET } : {}),
  };

  const pool = createPgPool();
  const app = await buildHttpApp({
    pool,
    authConfig,
    logger: true,
    enableOutboxWorker: process.env.ENABLE_OUTBOX_WORKER !== 'false',
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Work Graph HTTP Server...');
    await app.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host, port });
}

start().catch((err) => {
  console.error('Failed to start HTTP server:', err);
  process.exit(1);
});
