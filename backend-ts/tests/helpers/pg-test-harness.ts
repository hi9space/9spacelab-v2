import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../../docs/schema.sql');

export function createTestPool(): Pool {
  return new Pool({
    host: process.env.TEST_PG_HOST ?? process.env.PG_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_PG_PORT ?? process.env.PG_PORT ?? 5432),
    database: process.env.TEST_PG_DATABASE ?? process.env.PG_DATABASE ?? 'ninespace_v2_test',
    user: process.env.TEST_PG_USER ?? process.env.PG_USER ?? 'postgres',
    password: process.env.TEST_PG_PASSWORD ?? process.env.PG_PASSWORD ?? 'postgres',
    max: 25,
    connectionTimeoutMillis: 5000,
  });
}

export async function resetSchemaAndSeed(pool: Pool): Promise<{
  workspaceId: string;
  userId: string;
  projectId: string;
  sectionIds: [string, string];
}> {
  const schemaSql = await readFile(SCHEMA_PATH, 'utf8');
  await pool.query(schemaSql);
  await pool.query(
    `TRUNCATE TABLE space_edges, space_nodes, spaces, plan_tasks, plans, outbox_events, auth_sessions, task_dependencies, project_tasks, project_members, model_has_roles, roles, tasks, sections, projects, users, workspaces RESTART IDENTITY CASCADE`,
  );

  const wsRes = await pool.query<{ id: string }>(
    `INSERT INTO workspaces (name, slug) VALUES ('Test Workspace', 'test-ws') RETURNING id::text AS id`,
  );
  const workspaceId = wsRes.rows[0]!.id;

  const userRes = await pool.query<{ id: string }>(
    `INSERT INTO users (name, email, password) VALUES ('Test Actor', 'actor@9space.test', '$2y$10$hash') RETURNING id::text AS id`,
  );
  const userId = userRes.rows[0]!.id;

  const projRes = await pool.query<{ id: string }>(
    `INSERT INTO projects (workspace_id, name, owner_id) VALUES ($1, 'Core Work Graph', $2) RETURNING id::text AS id`,
    [workspaceId, userId],
  );
  const projectId = projRes.rows[0]!.id;

  const secRes = await pool.query<{ id: string }>(
    `INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
     VALUES ($1, $2, 'Cần làm', 'F', FALSE),
            ($1, $2, 'Hoàn thành', 'V', TRUE)
     RETURNING id::text AS id`,
    [workspaceId, projectId],
  );

  return {
    workspaceId,
    userId,
    projectId,
    sectionIds: [secRes.rows[0]!.id, secRes.rows[1]!.id],
  };
}
