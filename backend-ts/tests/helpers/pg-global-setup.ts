import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Cannot allocate free TCP port')));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
  });
}

export async function setup(): Promise<() => Promise<void>> {
  if (process.env.SKIP_EMBEDDED_PG === '1' || process.env.USE_EXTERNAL_PG === '1') {
    return async () => {};
  }

  const port = await getFreePort();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), '9space-pg-test-'));

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres_test_password',
    port,
    persistent: false,
    authMethod: 'password',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: (msg) => {
      console.error('[embedded-postgres]', msg);
    },
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase('ninespace_v2_test');

  process.env.TEST_PG_HOST = '127.0.0.1';
  process.env.TEST_PG_PORT = String(port);
  process.env.TEST_PG_DATABASE = 'ninespace_v2_test';
  process.env.TEST_PG_USER = 'postgres';
  process.env.TEST_PG_PASSWORD = 'postgres_test_password';

  return async () => {
    await pg.stop().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  };
}
