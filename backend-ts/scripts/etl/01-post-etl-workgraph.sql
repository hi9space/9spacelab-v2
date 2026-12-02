-- =============================================================================
-- 01-post-etl-workgraph.sql
-- Chạy SAU KHI pgloader đổ dữ liệu MySQL (`laravel`) vào PostgreSQL (`ninespace_v2`).
-- Nhiệm vụ:
--   1. Reset toàn bộ PostgreSQL sequences khớp MAX(id) của mọi bảng.
--   2. Khởi tạo/bổ sung cấu trúc Work Graph (workspaces, sections, project_tasks,
--      task_dependencies, outbox_events) với rank COLLATE "C".
--   3. Backfill dữ liệu từ `projects`, `tasks`, `project_task` hiện tại (idempotent).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Reset toàn bộ sequence trong schema public
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
    max_val BIGINT;
BEGIN
    FOR r IN
        SELECT
            n.nspname AS schema_name,
            c.relname AS table_name,
            a.attname AS column_name,
            pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) AS seq_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND a.attnum > 0
          AND NOT a.attisdropped
          AND pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) IS NOT NULL
    LOOP
        EXECUTE format('SELECT COALESCE(MAX(%I), 0) FROM %I.%I', r.column_name, r.schema_name, r.table_name)
        INTO max_val;

        IF max_val = 0 THEN
            EXECUTE format('SELECT setval(%L, 1, false)', r.seq_name);
        ELSE
            EXECUTE format('SELECT setval(%L, %s, true)', r.seq_name, max_val);
        END IF;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Workspaces & Bảng Work Graph mới (nếu chưa có)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workspaces (
    id         BIGSERIAL PRIMARY KEY,
    name       VARCHAR(255) NOT NULL,
    slug       VARCHAR(255) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO workspaces (id, name, slug)
VALUES (1, '9Space Internal', '9space-internal')
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('workspaces', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM workspaces), 1), true);

-- Hàm helper tạo Base-62 Lexorank 4 ký tự không kết thúc bằng '0' cho backfill SQL
CREATE OR REPLACE FUNCTION _etl_base62_rank(seq_index BIGINT, total_count BIGINT)
RETURNS VARCHAR(64)
LANGUAGE plpgsql
AS $$
DECLARE
    alphabet CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    step BIGINT;
    val BIGINT;
    encoded TEXT := '';
    rem INT;
    i INT;
BEGIN
    step := GREATEST(2, FLOOR((62::NUMERIC ^ 4) / GREATEST(total_count + 1, 1))::BIGINT);
    val := seq_index * step;
    IF (val % 62) = 0 THEN
        val := val + 1;
    END IF;
    FOR i IN 1..4 LOOP
        rem := (val % 62)::INT;
        encoded := substr(alphabet, rem + 1, 1) || encoded;
        val := val / 62;
    END LOOP;
    RETURN encoded;
END;
$$;

-- Mở rộng bảng projects & tasks hiện có để gắn workspace_id và start_at / due_at
ALTER TABLE projects ADD COLUMN IF NOT EXISTS workspace_id BIGINT NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id BIGINT NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS primary_project_id BIGINT NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_at TIMESTAMPTZ NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ NULL;

UPDATE tasks
SET primary_project_id = project_id
WHERE primary_project_id IS NULL;

-- Backfill start_at / due_at từ start_date/start_time và due_date/due_time của Laravel
UPDATE tasks
SET start_at = (start_date::text || ' ' || COALESCE(NULLIF(start_time::text, ''), '09:00:00'))::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
WHERE start_date IS NOT NULL AND start_at IS NULL;

UPDATE tasks
SET due_at = (due_date::text || ' ' || COALESCE(NULLIF(due_time::text, ''), '17:00:00'))::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
WHERE due_date IS NOT NULL AND due_at IS NULL;

-- Bảng sections
CREATE TABLE IF NOT EXISTS sections (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL DEFAULT 1 REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id   BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name         VARCHAR(150) NOT NULL,
    rank         VARCHAR(64) COLLATE "C" NOT NULL,
    is_done      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_sections_project_rank
    ON sections (project_id, rank COLLATE "C" ASC);

-- Backfill sections từ projects.sections JSONB (hoặc mặc định 3 cột)
DO $$
DECLARE
    p RECORD;
    sec_arr JSONB;
    sec_name TEXT;
    idx INT;
    total INT;
BEGIN
    FOR p IN SELECT id, workspace_id, sections FROM projects LOOP
        sec_arr := COALESCE(p.sections, '["Cần làm", "Đang làm", "Hoàn thành"]'::jsonb);
        IF jsonb_typeof(sec_arr) <> 'array' OR jsonb_array_length(sec_arr) = 0 THEN
            sec_arr := '["Cần làm", "Đang làm", "Hoàn thành"]'::jsonb;
        END IF;
        total := jsonb_array_length(sec_arr);
        idx := 0;
        FOR sec_name IN SELECT jsonb_array_elements_text(sec_arr) LOOP
            idx := idx + 1;
            INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
            VALUES (
                p.workspace_id,
                p.id,
                sec_name,
                _etl_base62_rank(idx, total),
                (idx = total OR sec_name IN ('Đã xong', 'Done', 'Xong', 'Completed', 'Hoàn thành'))
            )
            ON CONFLICT (project_id, name) DO NOTHING;
        END LOOP;
    END LOOP;
END $$;

-- Đảm bảo các status cũ trên tasks không nằm trong projects.sections vẫn có section fallback
INSERT INTO sections (workspace_id, project_id, name, rank, is_done)
SELECT DISTINCT
    COALESCE(t.workspace_id, 1),
    pt.project_id,
    COALESCE(NULLIF(TRIM(t.status), ''), 'Cần làm') AS sec_name,
    'zV' AS rank,
    FALSE
FROM project_task pt
JOIN tasks t ON t.id = pt.task_id
WHERE NOT EXISTS (
    SELECT 1 FROM sections s
    WHERE s.project_id = pt.project_id
      AND s.name = COALESCE(NULLIF(TRIM(t.status), ''), 'Cần làm')
)
ON CONFLICT (project_id, name) DO NOTHING;

-- Bảng project_tasks chuẩn Work Graph
CREATE TABLE IF NOT EXISTS project_tasks (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL DEFAULT 1 REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id   BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    section_id   BIGINT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    task_id      BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    rank         VARCHAR(64) COLLATE "C" NOT NULL,
    is_primary   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_project_tasks_section_rank
    ON project_tasks (project_id, section_id, rank COLLATE "C" ASC, id ASC);

-- Backfill project_tasks từ project_task + tasks (theo thứ tự order_index ASC, id ASC)
WITH ranked AS (
    SELECT
        COALESCE(t.workspace_id, 1) AS workspace_id,
        pt.project_id,
        s.id AS section_id,
        pt.task_id,
        pt.is_primary,
        ROW_NUMBER() OVER (PARTITION BY pt.project_id, s.id ORDER BY COALESCE(t.order_index, 0) ASC, t.id ASC) AS rn,
        COUNT(*) OVER (PARTITION BY pt.project_id, s.id) AS total_in_sec,
        pt.created_at,
        pt.updated_at
    FROM project_task pt
    JOIN tasks t ON t.id = pt.task_id
    JOIN sections s ON s.project_id = pt.project_id
                   AND s.name = COALESCE(NULLIF(TRIM(t.status), ''), 'Cần làm')
)
INSERT INTO project_tasks (workspace_id, project_id, section_id, task_id, rank, is_primary, created_at, updated_at)
SELECT
    workspace_id,
    project_id,
    section_id,
    task_id,
    _etl_base62_rank(rn, total_in_sec),
    is_primary,
    COALESCE(created_at, NOW()),
    COALESCE(updated_at, NOW())
FROM ranked
ON CONFLICT (project_id, task_id) DO NOTHING;

-- Bảng task_dependencies
CREATE TABLE IF NOT EXISTS task_dependencies (
    id               BIGSERIAL PRIMARY KEY,
    workspace_id     BIGINT NOT NULL DEFAULT 1 REFERENCES workspaces(id) ON DELETE CASCADE,
    blocking_task_id BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    blocked_task_id  BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    dependency_type  VARCHAR(10) NOT NULL DEFAULT 'FS',
    created_by       BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_no_self_dependency CHECK (blocking_task_id <> blocked_task_id),
    CONSTRAINT uq_task_dependency_edge UNIQUE (blocking_task_id, blocked_task_id)
);

CREATE INDEX IF NOT EXISTS idx_task_dependencies_ws_blocking
    ON task_dependencies (workspace_id, blocking_task_id, blocked_task_id);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_ws_blocked
    ON task_dependencies (workspace_id, blocked_task_id, blocking_task_id);

-- Bảng outbox_events
CREATE TABLE IF NOT EXISTS outbox_events (
    id             BIGSERIAL PRIMARY KEY,
    workspace_id   BIGINT NOT NULL DEFAULT 1 REFERENCES workspaces(id) ON DELETE CASCADE,
    aggregate_type VARCHAR(50) NOT NULL,
    aggregate_id   BIGINT NOT NULL,
    event_type     VARCHAR(100) NOT NULL,
    actor_id       BIGINT NULL,
    payload        JSONB NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts       INTEGER NOT NULL DEFAULT 0,
    last_error     TEXT NULL,
    available_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at   TIMESTAMPTZ NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
    ON outbox_events (status, available_at, id) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION notify_workgraph_outbox()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('workgraph_outbox', NEW.id::text);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_outbox_events_notify ON outbox_events;
CREATE TRIGGER trg_outbox_events_notify
    AFTER INSERT ON outbox_events
    FOR EACH ROW
    EXECUTE FUNCTION notify_workgraph_outbox();

-- Bảng auth_sessions cho Auth Bridge (JWT + Revocable Session)
CREATE TABLE IF NOT EXISTS auth_sessions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id BIGINT NOT NULL DEFAULT 1 REFERENCES workspaces(id) ON DELETE CASCADE,
    token_jti    VARCHAR(128) NOT NULL UNIQUE,
    user_agent   TEXT NULL,
    ip_address   VARCHAR(64) NULL,
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_active
    ON auth_sessions (user_id, expires_at) WHERE revoked_at IS NULL;

DROP FUNCTION IF EXISTS _etl_base62_rank(BIGINT, BIGINT);

COMMIT;
