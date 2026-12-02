import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import mysql from 'mysql2/promise';
import { Pool } from 'pg';
import WebSocket from 'ws';
import { buildHttpApp } from '../dist/src/http/app.js';
import { runMysqlToPgMigration } from './etl/run-mysql-to-pg.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_TS_DIR = path.resolve(__dirname, '..');
const WORKSPACE_DIR = path.resolve(BACKEND_TS_DIR, '..');
const FRONTEND_DIR = path.join(WORKSPACE_DIR, 'frontend');
const SCHEMA_PATH = path.join(BACKEND_TS_DIR, 'docs/schema.sql');
const DRYRUN_DIR = process.env.DRYRUN_DIR ?? path.join(os.homedir(), '9space-migration-dryrun');
const MYSQL_BIN_DIR = process.env.MYSQL_BIN_DIR ?? '/usr/local/opt/mysql@8.0/bin';

const args = new Set(process.argv.slice(2));
const isServeMode = args.has('--serve');
const useSnapshot = args.has('--snapshot');

const API_PORT = Number(process.env.E2E_API_PORT ?? 4000);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3000);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Cannot allocate free port')));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Wait and retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function seedDemoData(pool) {
  const schemaSql = await readFile(SCHEMA_PATH, 'utf8');
  await pool.query(schemaSql);

  const ws = await pool.query(
    `INSERT INTO workspaces (name, slug)
     VALUES ('9Space Internal', '9space-internal')
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
     RETURNING id::text AS id`,
  );
  const workspaceId = ws.rows[0].id;

  // Hash Laravel chuẩn cho mật khẩu 'password'
  const laravelPasswordHash = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi';

  const insertUser = async (name, email, phone, accountGroup = 'customer', role = 'member') => {
    const res = await pool.query(
      `INSERT INTO users (name, email, phone, password, role, account_group, is_active, status)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'active')
       RETURNING id::text AS id`,
      [name, email, phone, laravelPasswordHash, role, accountGroup],
    );
    return res.rows[0].id;
  };

  const ownerId = await insertUser('Minh Owner', 'owner@9space.test', '0901000001', 'customer', 'owner');
  const memberId = await insertUser('Lan Designer', 'member@9space.test', '0901000002', 'staff', 'member');
  const viewerId = await insertUser('Nam Viewer', 'viewer@9space.test', '0901000003', 'customer', 'member');

  const proj = await pool.query(
    `INSERT INTO projects (workspace_id, name, color, owner_id)
     VALUES ($1, '9space Launch Campaign Q4', '#6366f1', $2)
     RETURNING id::text AS id`,
    [workspaceId, ownerId],
  );
  const projectId = proj.rows[0].id;

  await pool.query(
    `INSERT INTO project_members (project_id, user_id, role)
     VALUES ($1, $2, 'member'), ($1, $3, 'viewer')`,
    [projectId, memberId, viewerId],
  );

  const secs = await pool.query(
    `INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
     VALUES ($1, $2, 'Cần làm', 'B', FALSE),
            ($1, $2, 'Đang làm', 'F', FALSE),
            ($1, $2, 'Hoàn thành', 'J', TRUE)
     RETURNING id::text AS id, name`,
    [workspaceId, projectId],
  );
  const secTodoId = secs.rows[0].id;
  const secDoingId = secs.rows[1].id;

  const insertTask = async (title, secId, rank, assigneeId, startAt, dueAt) => {
    const t = await pool.query(
      `INSERT INTO tasks (workspace_id, project_id, primary_project_id, title, status, priority, creator_id, assignee_id, start_at, due_at)
       VALUES ($1, $2, $2, $3, 'Cần làm', 'High', $4, $5, $6, $7)
       RETURNING id::text AS id`,
      [workspaceId, projectId, title, ownerId, assigneeId, startAt, dueAt],
    );
    const tid = t.rows[0].id;
    await pool.query(
      `INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary)
       VALUES ($1, $2, $3, $4, $5, TRUE)`,
      [workspaceId, projectId, secId, tid, rank],
    );
    return tid;
  };

  const t1 = await insertTask('Key Visual & Concept', secDoingId, 'B', memberId, '2026-12-01T09:00:00Z', '2026-12-03T17:00:00Z');
  const t2 = await insertTask('Landing Hero Animation', secTodoId, 'B', ownerId, '2026-12-04T09:00:00Z', '2026-12-06T17:00:00Z');
  const t3 = await insertTask('Ad Video Cutdown', secTodoId, 'F', memberId, '2026-12-05T09:00:00Z', '2026-12-07T17:00:00Z');
  const t4 = await insertTask('Final Client Sign-off', secTodoId, 'J', ownerId, '2026-12-09T09:00:00Z', '2026-12-10T17:00:00Z');

  await pool.query(
    `INSERT INTO task_dependencies (workspace_id, blocking_task_id, blocked_task_id, created_by)
     VALUES ($1, $2, $3, $6), ($1, $2, $4, $6), ($1, $3, $5, $6), ($1, $4, $5, $6)`,
    [workspaceId, t1, t2, t3, t4, ownerId],
  );

  return { workspaceId, projectId, secTodoId, secDoingId };
}

async function importVpsSnapshotIntoPg(pgPort, pgDb, pgUser, pgPass) {
  const files = await readdir(DRYRUN_DIR);
  const coreFiles = files.filter((f) => f.startsWith('snapshot_core_') && f.endsWith('.sql.gz')).sort();
  if (coreFiles.length === 0) {
    throw new Error(`Không tìm thấy snapshot_core_*.sql.gz trong ${DRYRUN_DIR}`);
  }
  const latestCore = coreFiles[coreFiles.length - 1];
  const corePath = path.join(DRYRUN_DIR, latestCore);
  const mysqlPort = await getFreePort();
  const mysqlDir = await mkdtemp(path.join(os.tmpdir(), '9space-e2e-mysql-'));
  const mysqlSocket = path.join(mysqlDir, 'mysql.sock');
  const mysqldBin = path.join(MYSQL_BIN_DIR, 'mysqld');
  const mysqlBin = path.join(MYSQL_BIN_DIR, 'mysql');

  await execFileAsync(mysqldBin, ['--initialize-insecure', `--datadir=${mysqlDir}`]);
  const mysqld = spawn(
    mysqldBin,
    [`--datadir=${mysqlDir}`, `--port=${mysqlPort}`, '--bind-address=127.0.0.1', `--socket=${mysqlSocket}`, '--mysqlx=0', '--max_allowed_packet=256M'],
    { stdio: 'ignore' },
  );

  try {
    for (let i = 0; i < 40; i++) {
      try {
        const conn = await mysql.createConnection({ host: '127.0.0.1', port: mysqlPort, user: 'root', password: '' });
        await conn.query('SELECT 1');
        await conn.end();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    const conn = await mysql.createConnection({ host: '127.0.0.1', port: mysqlPort, user: 'root', password: '' });
    await conn.query('CREATE DATABASE `laravel_e2e` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await conn.end();

    await execFileAsync('bash', ['-c', `gunzip -c "${corePath}" | "${mysqlBin}" -h 127.0.0.1 -P ${mysqlPort} -u root laravel_e2e`], {
      maxBuffer: 64 * 1024 * 1024,
    });

    await runMysqlToPgMigration({
      mysqlConfig: { host: '127.0.0.1', port: mysqlPort, database: 'laravel_e2e', user: 'root', password: '' },
      pgConfig: { host: '127.0.0.1', port: pgPort, database: pgDb, user: pgUser, password: pgPass },
    });
  } finally {
    mysqld.kill('SIGTERM');
    await rm(mysqlDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function runSmokeAssertions(webBase, apiBase, seed) {
  console.log(`[E2E] Kiểm tra Next.js SSR pages (/login, /work/${seed.projectId})...`);
  const loginPage = await fetch(`${webBase}/login`);
  if (loginPage.status !== 200) throw new Error(`/login returned ${loginPage.status}`);

  const workPage = await fetch(`${webBase}/work/${seed.projectId}`);
  if (workPage.status !== 200) throw new Error(`/work/${seed.projectId} returned ${workPage.status}`);

  console.log('[E2E] Kiểm tra Login qua Next.js Proxy (/api/v2/auth/login -> HttpOnly Cookie)...');
  const loginRes = await fetch(`${webBase}/api/v2/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'owner@9space.test', password: 'password', workspaceId: seed.workspaceId }),
  });
  if (loginRes.status !== 200) throw new Error(`Proxied login failed: ${loginRes.status}`);

  const setCookie = loginRes.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0];
  if (!cookiePair) throw new Error('Missing HttpOnly session cookie from proxied login');

  console.log('[E2E] Kết nối WebSocket & kiểm tra CRUD Work Graph + Outbox Realtime...');
  const wsUrl = apiBase.replace(/^http/, 'ws') + `/api/v2/ws?projectId=${seed.projectId}`;
  const receivedEvents = [];
  const ws = new WebSocket(wsUrl, { headers: { cookie: cookiePair } });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS subscribe timeout')), 5000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'subscribed') {
        clearTimeout(timer);
        resolve();
      } else if (msg.type === 'workgraph.event') {
        receivedEvents.push(msg);
      }
    });
    ws.on('error', reject);
  });

  // 1. Tạo section mới qua Next.js proxy
  const secRes = await fetch(`${webBase}/api/v2/projects/${seed.projectId}/sections`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookiePair },
    body: JSON.stringify({ name: 'QA Kiểm duyệt' }),
  });
  if (secRes.status !== 201) throw new Error(`Create section failed: ${secRes.status}`);
  const secJson = await secRes.json();
  const newSecId = secJson.data.id;

  // 2. Tạo task qua Next.js proxy
  const createTaskRes = await fetch(`${webBase}/api/v2/projects/${seed.projectId}/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookiePair },
    body: JSON.stringify({ title: 'Smoke E2E Task', sectionId: newSecId, priority: 'Urgent' }),
  });
  if (createTaskRes.status !== 201) throw new Error(`Create task failed: ${createTaskRes.status}`);
  const createdTask = (await createTaskRes.json()).data;

  // 3. Cập nhật task (PATCH /api/v2/tasks/:id)
  const patchRes = await fetch(`${webBase}/api/v2/tasks/${createdTask.taskId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: cookiePair },
    body: JSON.stringify({ title: 'Smoke E2E Task Updated', description: 'Live E2E passed' }),
  });
  if (patchRes.status !== 200) throw new Error(`Patch task failed: ${patchRes.status}`);

  // 4. Kiểm tra Board qua proxy có đủ section, task updated, dependencies & members
  const boardRes = await fetch(`${webBase}/api/v2/projects/${seed.projectId}/board`, {
    headers: { cookie: cookiePair },
  });
  if (boardRes.status !== 200) throw new Error(`Get board failed: ${boardRes.status}`);
  const board = (await boardRes.json()).data;
  if (!board.tasks.some((t) => t.task_id === createdTask.taskId && t.title === 'Smoke E2E Task Updated')) {
    throw new Error('Updated task missing in GET /board');
  }
  if ((board.dependencies?.length ?? 0) !== 4) {
    throw new Error(`Expected 4 DAG edges in board, got ${board.dependencies?.length}`);
  }

  // 5. Đợi WS nhận đủ event Realtime từ PostgreSQL Outbox Worker
  for (let i = 0; i < 40; i++) {
    if (
      receivedEvents.some((e) => e.eventType === 'section.created') &&
      receivedEvents.some((e) => e.eventType === 'task.created') &&
      receivedEvents.some((e) => e.eventType === 'task.updated')
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  const eventTypes = receivedEvents.map((e) => e.eventType);
  if (!eventTypes.includes('section.created') || !eventTypes.includes('task.created') || !eventTypes.includes('task.updated')) {
    throw new Error(`Missing expected WS events. Received: ${JSON.stringify(eventTypes)}`);
  }

  // 6. Xóa mềm task
  const delRes = await fetch(`${webBase}/api/v2/tasks/${createdTask.taskId}`, {
    method: 'DELETE',
    headers: { cookie: cookiePair },
  });
  if (delRes.status !== 200) throw new Error(`Delete task failed: ${delRes.status}`);

  ws.close();
  console.log('[E2E] ✅ Toàn bộ luồng Full-Stack (Next.js :3000 -> Proxy -> Fastify :4000 -> Outbox/WS -> PostgreSQL) PASS 100%!');
}

async function main() {
  if (!existsSync(path.join(FRONTEND_DIR, '.next'))) {
    throw new Error('Chưa tìm thấy build Next.js (.next). Chạy: npm --prefix frontend run build');
  }

  const pgPort = await getFreePort();
  const pgDir = await mkdtemp(path.join(os.tmpdir(), '9space-e2e-pg-'));
  const pgUser = 'postgres';
  const pgPass = 'postgres_e2e_pass';
  const pgDb = 'ninespace_v2_e2e';

  const embeddedPg = new EmbeddedPostgres({
    databaseDir: pgDir,
    user: pgUser,
    password: pgPass,
    port: pgPort,
    persistent: false,
    authMethod: 'password',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
  });

  let pool = null;
  let app = null;
  let nextChild = null;

  try {
    console.log(`[E2E] Khởi động Embedded PostgreSQL trên port ${pgPort}...`);
    await embeddedPg.initialise();
    await embeddedPg.start();
    await embeddedPg.createDatabase(pgDb);

    pool = new Pool({ host: '127.0.0.1', port: pgPort, database: pgDb, user: pgUser, password: pgPass, max: 15 });

    let seed = { workspaceId: '1', projectId: '1' };
    if (useSnapshot) {
      console.log('[E2E] Đang nạp dữ liệu thật từ VPS snapshot...');
      await importVpsSnapshotIntoPg(pgPort, pgDb, pgUser, pgPass);
    } else {
      seed = await seedDemoData(pool);
    }

    app = await buildHttpApp({
      pool,
      authConfig: {
        jwtSecret: 'local-e2e-jwt-secret-key-at-least-32-chars',
        bridgeSecret: 'local-e2e-bridge-secret-key-32-chars',
        cookieName: 'ninespace_v2_token',
        sessionTtlSeconds: 86400,
      },
      logger: false,
      enableOutboxWorker: true,
    });

    const apiBase = await app.listen({ host: '127.0.0.1', port: API_PORT });
    console.log(`[E2E] Fastify API + Realtime đang chạy tại ${apiBase}`);

    const nextBin = path.join(FRONTEND_DIR, 'node_modules/next/dist/bin/next');
    nextChild = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(WEB_PORT)], {
      cwd: FRONTEND_DIR,
      env: { ...process.env, BACKEND_TS_URL: apiBase },
      stdio: isServeMode ? 'inherit' : 'pipe',
    });

    const webBase = `http://127.0.0.1:${WEB_PORT}`;
    await waitForHttp(`${webBase}/login`);
    console.log(`[E2E] Next.js V2 UI đang chạy tại ${webBase}`);

    if (isServeMode) {
      console.log('\n=== MÔI TRƯỜNG LOCAL V2 ĐANG MỞ ===');
      console.log(`• Đăng nhập: ${webBase}/login`);
      console.log(`• Work Graph Board: ${webBase}/work/${seed.projectId}`);
      if (!useSnapshot) {
        console.log('• Tài khoản demo: owner@9space.test / password (hoặc member@9space.test, viewer@9space.test)');
      }
      console.log('• Nhấn Ctrl+C để dừng toàn bộ.');

      await new Promise((resolve) => {
        process.on('SIGINT', resolve);
        process.on('SIGTERM', resolve);
      });
    } else {
      await runSmokeAssertions(webBase, apiBase, seed);
    }
  } finally {
    if (nextChild) {
      nextChild.kill('SIGTERM');
    }
    if (app) {
      await app.close().catch(() => undefined);
    }
    if (pool) {
      await pool.end().catch(() => undefined);
    }
    await embeddedPg.stop().catch(() => undefined);
    await rm(pgDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[E2E ERROR]', err);
  process.exit(1);
});
