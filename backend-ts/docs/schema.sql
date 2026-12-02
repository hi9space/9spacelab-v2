-- =============================================================================
-- 9spacelab Work Graph Core Schema (PostgreSQL 14+)
-- Hỗ trợ: Ordering Service (Lexorank COLLATE "C"), DAG Dependencies & Outbox
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Workspaces & Users (tối giản cho core engine; khớp ID bigint từ MySQL/9spacelab)
CREATE TABLE IF NOT EXISTS workspaces (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    slug        VARCHAR(255) NOT NULL UNIQUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id            BIGSERIAL PRIMARY KEY,
    name          VARCHAR(255) NOT NULL,
    email         VARCHAR(255) NULL UNIQUE,
    phone         VARCHAR(20) NULL UNIQUE,
    password      VARCHAR(255) NOT NULL,
    role          VARCHAR(100) NOT NULL DEFAULT 'member',
    account_group VARCHAR(50) NOT NULL DEFAULT 'staff',
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    status        VARCHAR(30) NOT NULL DEFAULT 'active',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
    id         BIGSERIAL PRIMARY KEY,
    name       VARCHAR(255) NOT NULL,
    guard_name VARCHAR(255) NOT NULL DEFAULT 'web',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (name, guard_name)
);

CREATE TABLE IF NOT EXISTS model_has_roles (
    role_id    BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    model_type VARCHAR(255) NOT NULL,
    model_id   BIGINT NOT NULL,
    PRIMARY KEY (role_id, model_id, model_type)
);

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

-- 2. Projects & Sections
CREATE TABLE IF NOT EXISTS projects (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name         VARCHAR(255) NOT NULL,
    color        VARCHAR(20) NOT NULL DEFAULT '#0ea5e9',
    status       VARCHAR(50) NOT NULL DEFAULT 'on_track',
    owner_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_members (
    id         BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       VARCHAR(50) NOT NULL DEFAULT 'member',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS sections (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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

-- 3. Tasks (hỗ trợ start_at / due_at UTC và soft deletes)
CREATE TABLE IF NOT EXISTS tasks (
    id              BIGSERIAL PRIMARY KEY,
    workspace_id    BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title           VARCHAR(255) NOT NULL,
    description     TEXT NULL,
    status          VARCHAR(150) NOT NULL DEFAULT 'Cần làm',
    priority        VARCHAR(50) NOT NULL DEFAULT 'Medium',
    project_id      BIGINT NULL REFERENCES projects(id) ON DELETE SET NULL,
    primary_project_id BIGINT NULL REFERENCES projects(id) ON DELETE SET NULL,
    parent_id       BIGINT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    assignee_id     BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    creator_id      BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    start_at        TIMESTAMPTZ NULL,
    due_at          TIMESTAMPTZ NULL,
    estimated_hours NUMERIC(6, 2) NULL,
    completed_at    TIMESTAMPTZ NULL,
    deleted_at      TIMESTAMPTZ NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_tasks_dates_order CHECK (
        start_at IS NULL OR due_at IS NULL OR start_at <= due_at
    )
);

CREATE INDEX IF NOT EXISTS idx_tasks_workspace_active
    ON tasks (workspace_id, id) WHERE deleted_at IS NULL;

-- 4. Project Tasks (Multi-homing + Lexorank ordering với COLLATE "C")
CREATE TABLE IF NOT EXISTS project_tasks (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id   BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    section_id   BIGINT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    task_id      BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    rank         VARCHAR(64) COLLATE "C" NOT NULL,
    is_primary   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, task_id)
);

-- Index bắt buộc dùng COLLATE "C" để khớp 100% ASCII Base-62
CREATE INDEX IF NOT EXISTS idx_project_tasks_section_rank
    ON project_tasks (project_id, section_id, rank COLLATE "C" ASC, id ASC);

-- 5. Task Dependencies (DAG edges: blocking_task_id -> blocked_task_id)
CREATE TABLE IF NOT EXISTS task_dependencies (
    id               BIGSERIAL PRIMARY KEY,
    workspace_id     BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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

-- 6. Outbox Events (Transactional Outbox Pattern)
CREATE TABLE IF NOT EXISTS outbox_events (
    id             BIGSERIAL PRIMARY KEY,
    workspace_id   BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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

-- 7. Wave 1A: Plans & Spaces
CREATE TABLE IF NOT EXISTS plans (
    id          BIGSERIAL PRIMARY KEY,
    title       VARCHAR(255) NOT NULL,
    description TEXT NULL,
    color       VARCHAR(20) NOT NULL DEFAULT '#6366f1',
    share_token VARCHAR(64) NULL UNIQUE,
    creator_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_tasks (
    id           BIGSERIAL PRIMARY KEY,
    plan_id      BIGINT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    title        VARCHAR(255) NOT NULL,
    description  TEXT NULL,
    assignee_id  BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    project_id   BIGINT NULL REFERENCES projects(id) ON DELETE SET NULL,
    task_type_id BIGINT NULL,
    priority     VARCHAR(20) NOT NULL DEFAULT 'Medium',
    start_date   DATE NULL,
    due_date     DATE NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
    task_id      BIGINT NULL REFERENCES tasks(id) ON DELETE SET NULL,
    order_index  INTEGER NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plan_tasks_plan_order
    ON plan_tasks (plan_id, order_index ASC, id ASC);

CREATE TABLE IF NOT EXISTS spaces (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    description TEXT NULL,
    is_public   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS space_nodes (
    id         BIGSERIAL PRIMARY KEY,
    space_id   BIGINT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    node_id    VARCHAR(255) NOT NULL,
    type       VARCHAR(255) NOT NULL,
    position_x NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    position_y NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    data       JSONB NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (space_id, node_id)
);

CREATE TABLE IF NOT EXISTS space_edges (
    id             BIGSERIAL PRIMARY KEY,
    space_id       BIGINT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    edge_id        VARCHAR(255) NOT NULL,
    source_node_id VARCHAR(255) NOT NULL,
    target_node_id VARCHAR(255) NOT NULL,
    source_handle  VARCHAR(255) NULL,
    target_handle  VARCHAR(255) NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (space_id, edge_id)
);
