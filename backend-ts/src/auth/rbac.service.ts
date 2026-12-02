import type { Pool } from 'pg';
import { ForbiddenError, NotFoundError } from '../common/errors.js';
import type { AuthenticatedUser } from './types.js';

/**
 * RBAC Service tái hiện chính xác logic `ProjectMemberAccess` của Laravel:
 * - Admin (`account_group === 'admin'` hoặc Spatie role `admin`) có toàn quyền.
 * - Chủ dự án (`projects.owner_id === user.id`) có toàn quyền trong dự án đó.
 * - Thành viên `project_members` có vai trò `viewer` chỉ được đọc, bị chặn mọi thao tác ghi/di chuyển/phụ thuộc.
 */
export class RbacService {
  constructor(private readonly pool: Pool) {}

  isAdmin(user: AuthenticatedUser): boolean {
    return user.accountGroup === 'admin' || user.roles.includes('admin');
  }

  async canAccessProject(user: AuthenticatedUser, projectId: string): Promise<boolean> {
    if (this.isAdmin(user)) return true;

    const projRes = await this.pool.query<{ owner_id: string }>(
      `SELECT owner_id::text AS owner_id
       FROM projects
       WHERE id = $1 AND workspace_id = $2`,
      [projectId, user.workspaceId],
    );
    const proj = projRes.rows[0];
    if (!proj) {
      throw new NotFoundError(`Project ${projectId} not found.`);
    }
    if (proj.owner_id === user.id) return true;

    const memberRes = await this.pool.query<{ role: string }>(
      `SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
      [projectId, user.id],
    );
    return memberRes.rows.length > 0;
  }

  async canEditProjectContent(user: AuthenticatedUser, projectId: string): Promise<boolean> {
    if (this.isAdmin(user)) return true;

    const projRes = await this.pool.query<{ owner_id: string }>(
      `SELECT owner_id::text AS owner_id
       FROM projects
       WHERE id = $1 AND workspace_id = $2`,
      [projectId, user.workspaceId],
    );
    const proj = projRes.rows[0];
    if (!proj) {
      throw new NotFoundError(`Project ${projectId} not found.`);
    }
    if (proj.owner_id === user.id) return true;

    const memberRes = await this.pool.query<{ role: string }>(
      `SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
      [projectId, user.id],
    );
    const role = memberRes.rows[0]?.role;
    return role !== undefined && role !== 'viewer';
  }

  async assertCanAccessProject(user: AuthenticatedUser, projectId: string): Promise<void> {
    const allowed = await this.canAccessProject(user, projectId);
    if (!allowed) {
      throw new ForbiddenError('Không có quyền truy cập dự án này.');
    }
  }

  async assertCanEditProjectContent(user: AuthenticatedUser, projectId: string): Promise<void> {
    const allowed = await this.canEditProjectContent(user, projectId);
    if (!allowed) {
      throw new ForbiddenError('Không có quyền chỉnh sửa nội dung dự án này.');
    }
  }

  async canAccessTask(user: AuthenticatedUser, taskId: string): Promise<boolean> {
    const taskRes = await this.pool.query<{
      id: string;
      creator_id: string | null;
      assignee_id: string | null;
      primary_project_id: string | null;
    }>(
      `SELECT id::text AS id,
              creator_id::text AS creator_id,
              assignee_id::text AS assignee_id,
              primary_project_id::text AS primary_project_id
       FROM tasks
       WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [taskId, user.workspaceId],
    );
    const task = taskRes.rows[0];
    if (!task) {
      throw new NotFoundError(`Task ${taskId} not found.`);
    }

    if (this.isAdmin(user)) return true;
    if (task.creator_id === user.id || task.assignee_id === user.id) return true;

    const projIdsRes = await this.pool.query<{ project_id: string }>(
      `SELECT DISTINCT project_id::text AS project_id
       FROM project_tasks
       WHERE task_id = $1 AND workspace_id = $2`,
      [taskId, user.workspaceId],
    );
    const projectIds = new Set<string>(projIdsRes.rows.map((r) => r.project_id));
    if (task.primary_project_id) projectIds.add(task.primary_project_id);

    for (const pid of projectIds) {
      if (await this.canAccessProject(user, pid)) {
        return true;
      }
    }

    return false;
  }

  async canEditTask(user: AuthenticatedUser, taskId: string): Promise<boolean> {
    const taskRes = await this.pool.query<{
      id: string;
      creator_id: string | null;
      assignee_id: string | null;
      primary_project_id: string | null;
    }>(
      `SELECT id::text AS id,
              creator_id::text AS creator_id,
              assignee_id::text AS assignee_id,
              primary_project_id::text AS primary_project_id
       FROM tasks
       WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
      [taskId, user.workspaceId],
    );
    const task = taskRes.rows[0];
    if (!task) {
      throw new NotFoundError(`Task ${taskId} not found.`);
    }

    if (this.isAdmin(user)) return true;

    const projIdsRes = await this.pool.query<{ project_id: string }>(
      `SELECT DISTINCT project_id::text AS project_id
       FROM project_tasks
       WHERE task_id = $1 AND workspace_id = $2`,
      [taskId, user.workspaceId],
    );
    const projectIds = Array.from(
      new Set<string>([
        ...projIdsRes.rows.map((r) => r.project_id),
        ...(task.primary_project_id ? [task.primary_project_id] : []),
      ]),
    );

    if (projectIds.length > 0) {
      for (const pid of projectIds) {
        if (await this.canEditProjectContent(user, pid)) {
          return true;
        }
      }

      // Chặn triệt để vai trò 'viewer' dù là creator/assignee trên dự án đó (khớp ProjectMemberAccess.php)
      const viewerRes = await this.pool.query<{ exists: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM project_members
           WHERE project_id = ANY($1::bigint[])
             AND user_id = $2
             AND role = 'viewer'
         ) AS exists`,
        [projectIds, user.id],
      );
      if (viewerRes.rows[0]?.exists) {
        return false;
      }
    }

    return task.creator_id === user.id || task.assignee_id === user.id;
  }

  async assertCanAccessTask(user: AuthenticatedUser, taskId: string): Promise<void> {
    if (!(await this.canAccessTask(user, taskId))) {
      throw new ForbiddenError('Không có quyền truy cập task này.');
    }
  }

  async assertCanEditTask(user: AuthenticatedUser, taskId: string): Promise<void> {
    if (!(await this.canEditTask(user, taskId))) {
      throw new ForbiddenError('Không có quyền chỉnh sửa task này.');
    }
  }
}
