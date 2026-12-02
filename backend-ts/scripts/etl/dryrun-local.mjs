import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import mysql from 'mysql2/promise';
import { Client as PgClient } from 'pg';
import { runMysqlToPgMigration } from './run-mysql-to-pg.mjs';
import { verifyParity } from './02-verify-parity.mjs';

const execFileAsync = promisify(execFile);

const MYSQL_BIN_DIR = process.env.MYSQL_BIN_DIR ?? '/usr/local/opt/mysql@8.0/bin';
const DRYRUN_DIR = process.env.DRYRUN_DIR ?? path.join(os.homedir(), '9space-migration-dryrun');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate port')));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForMysql(port, socket) {
  for (let i = 0; i < 40; i++) {
    try {
      const conn = await mysql.createConnection({
        host: '127.0.0.1',
        port,
        user: 'root',
        password: '',
      });
      await conn.query('SELECT 1');
      await conn.end();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Temporary MySQL instance on port ${port} (${socket}) failed to start in time.`);
}

async function loadGzippedSqlIntoMysql(gzPath, port, dbName) {
  const mysqlBin = path.join(MYSQL_BIN_DIR, 'mysql');
  const cmd = `gunzip -c "${gzPath}" | "${mysqlBin}" -h 127.0.0.1 -P ${port} -u root "${dbName}"`;
  await execFileAsync('bash', ['-c', cmd], { maxBuffer: 64 * 1024 * 1024 });
}

async function main() {
  const files = await readdir(DRYRUN_DIR);
  const coreFiles = files.filter((f) => f.startsWith('snapshot_core_') && f.endsWith('.sql.gz')).sort();
  if (coreFiles.length === 0) {
    throw new Error(`Không tìm thấy file snapshot_core_*.sql.gz trong ${DRYRUN_DIR}`);
  }

  const latestCore = coreFiles[coreFiles.length - 1];
  const stamp = latestCore.replace('snapshot_core_', '').replace('.sql.gz', '');
  const ephFile = `snapshot_ephemeral_schema_${stamp}.sql.gz`;
  const corePath = path.join(DRYRUN_DIR, latestCore);
  const ephPath = path.join(DRYRUN_DIR, ephFile);

  console.log(`[DRYRUN] Sử dụng snapshot mới nhất: ${latestCore}`);

  const mysqlPort = await getFreePort();
  const pgPort = await getFreePort();
  const mysqlDir = await mkdtemp(path.join(os.tmpdir(), '9space-mysql-dryrun-'));
  const pgDir = await mkdtemp(path.join(os.tmpdir(), '9space-pg-dryrun-'));
  const mysqlSocket = path.join(mysqlDir, 'mysql.sock');

  let mysqldChild = null;
  let embeddedPg = null;

  try {
    // 1. Khởi tạo & chạy MySQL 8.0 tạm thời tách biệt hoàn toàn với MySQL dev local (3306)
    console.log(`[DRYRUN] Khởi động MySQL tạm trên port ${mysqlPort} (datadir riêng, không đụng MySQL 3306)...`);
    const mysqldBin = path.join(MYSQL_BIN_DIR, 'mysqld');
    await execFileAsync(mysqldBin, [`--initialize-insecure`, `--datadir=${mysqlDir}`]);

    const { spawn } = await import('node:child_process');
    mysqldChild = spawn(
      mysqldBin,
      [
        `--datadir=${mysqlDir}`,
        `--port=${mysqlPort}`,
        `--bind-address=127.0.0.1`,
        `--socket=${mysqlSocket}`,
        `--mysqlx=0`,
        `--max_allowed_packet=256M`,
        `--innodb_buffer_pool_size=256M`,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    await waitForMysql(mysqlPort, mysqlSocket);

    const tmpMysqlConn = await mysql.createConnection({
      host: '127.0.0.1',
      port: mysqlPort,
      user: 'root',
      password: '',
    });
    await tmpMysqlConn.query(
      'CREATE DATABASE laravel_dryrun CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    );
    await tmpMysqlConn.end();

    console.log('[DRYRUN] Đang nạp snapshot vào MySQL tạm...');
    await loadGzippedSqlIntoMysql(corePath, mysqlPort, 'laravel_dryrun');
    if (existsSync(ephPath)) {
      await loadGzippedSqlIntoMysql(ephPath, mysqlPort, 'laravel_dryrun');
    }

    // 2. Khởi tạo & chạy PostgreSQL tạm thời
    console.log(`[DRYRUN] Khởi động PostgreSQL tạm trên port ${pgPort}...`);
    embeddedPg = new EmbeddedPostgres({
      databaseDir: pgDir,
      user: 'postgres',
      password: 'pg_dryrun_password',
      port: pgPort,
      persistent: false,
      authMethod: 'password',
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => {},
      onError: (e) => console.error('[PG]', e),
    });
    await embeddedPg.initialise();
    await embeddedPg.start();
    await embeddedPg.createDatabase('ninespace_v2_dryrun');

    // 3. Chạy ETL MySQL -> PostgreSQL + Backfill Work Graph
    console.log('[DRYRUN] Bắt đầu ETL chuyển 200 bảng sang PostgreSQL...');
    const stats = await runMysqlToPgMigration({
      mysqlHost: '127.0.0.1',
      mysqlPort,
      mysqlDatabase: 'laravel_dryrun',
      mysqlUser: 'root',
      mysqlPassword: '',
      pgHost: '127.0.0.1',
      pgPort,
      pgDatabase: 'ninespace_v2_dryrun',
      pgUser: 'postgres',
      pgPassword: 'pg_dryrun_password',
    });

    console.log(
      `[DRYRUN] ETL xong: ${stats.tablesCreated} bảng, ${stats.totalRowsCopied} rows, ${stats.indexesCreated} indexes, ${stats.foreignKeysCreated} FKs.`,
    );
    if (stats.warnings.length > 0) {
      console.warn(`[DRYRUN] Cảnh báo (${stats.warnings.length}):`, stats.warnings.slice(0, 15));
    }

    // 4. Chạy Parity Check
    const failures = await verifyParity({
      mysqlHost: '127.0.0.1',
      mysqlPort,
      mysqlDatabase: 'laravel_dryrun',
      mysqlUser: 'root',
      mysqlPassword: '',
      pgHost: '127.0.0.1',
      pgPort,
      pgDatabase: 'ninespace_v2_dryrun',
      pgUser: 'postgres',
      pgPassword: 'pg_dryrun_password',
    });

    // 5. Smoke test truy vấn Work Graph trực tiếp trên dữ liệu thật của VPS
    const pg = new PgClient({
      host: '127.0.0.1',
      port: pgPort,
      database: 'ninespace_v2_dryrun',
      user: 'postgres',
      password: 'pg_dryrun_password',
    });
    await pg.connect();
    try {
      const summary = await pg.query(`
        SELECT
          (SELECT COUNT(*) FROM projects)::int AS projects,
          (SELECT COUNT(*) FROM sections)::int AS sections,
          (SELECT COUNT(*) FROM tasks)::int AS tasks,
          (SELECT COUNT(*) FROM project_tasks)::int AS project_tasks,
          (SELECT COUNT(*) FROM project_tasks WHERE rank IS NULL OR rank = '')::int AS missing_ranks
      `);
      console.log('[DRYRUN] Work Graph Smoke Summary:', summary.rows[0]);
    } finally {
      await pg.end();
    }

    if (failures > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (embeddedPg) {
      await embeddedPg.stop().catch(() => undefined);
    }
    if (mysqldChild && !mysqldChild.killed) {
      mysqldChild.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 1000));
    }
    await rm(mysqlDir, { recursive: true, force: true }).catch(() => undefined);
    await rm(pgDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[DRYRUN FATAL]', err);
  process.exit(1);
});
