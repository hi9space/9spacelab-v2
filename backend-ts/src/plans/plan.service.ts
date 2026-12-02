import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { RbacService } from '../auth/rbac.service.js';
import type { AuthenticatedUser } from '../auth/types.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../common/errors.js';
import type { TransactionRunner } from '../common/outbox.js';
import type { OrderingService } from '../ordering/ordering.service.js';

export interface PlanSummaryDto {
  id: string;
  title: string;
  description: string | null;
  color: string;
  share_token: string | null;
  creator_id: string;
  creator_name: string;
  task_count: number;
  approved_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface PlanTaskDto {
  id: string;
  plan_id: string;
  title: string;
  description: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
  project_id: string | null;
  project_name: string | null;
  priority: string;
  start_date: string | null;
  due_date: string | null;
  status: 'draft' | 'approved';
  task_id: string | null;
  order_index: number;
  created_at: Date;
}

export class PlanService {
  constructor(
    private readonly pool: Pool,
    private readonly txRunner: TransactionRunner,
    private readonly rbac: RbacService,
    private readonly orderingService: OrderingService,
  ) {}

  async listPlans(): Promise<PlanSummaryDto[]> {
    const res = await this.pool.query<PlanSummaryDto>(
      `SELECT p.id::text AS id,
              p.title,
              p.description,
              p.color,
              p.share_token,
              p.creator_id::text AS creator_id,
              u.name AS creator_name,
              COUNT(pt.id)::int AS task_count,
              COUNT(pt.id) FILTER (WHERE pt.status = 'approved')::int AS approved_count,
              p.created_at,
              p.updated_at
       FROM plans p
       JOIN users u ON u.id = p.creator_id
       LEFT JOIN plan_tasks pt ON pt.plan_id = p.id
       GROUP BY p.id, u.name
       ORDER BY p.updated_at DESC, p.id DESC`,
    );
    return res.rows;
  }

  async createPlan(input: {
    title: string;
    description?: string | null;
    color?: string;
    creatorId: string;
  }): Promise<PlanSummaryDto> {
    const title = input.title.trim();
    if (!title) {
      throw new ValidationError('Tiêu đề kế hoạch không được để trống.');
    }

    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO plans (title, description, color, creator_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       RETURNING id::text AS id`,
      [title, input.description ?? null, input.color ?? '#6366f1', input.creatorId],
    );
    const detail = await this.getPlanDetail(res.rows[0]!.id);
    return detail.plan;
  }

  async getPlanDetail(planId: string): Promise<{ plan: PlanSummaryDto; items: PlanTaskDto[] }> {
    const planRes = await this.pool.query<PlanSummaryDto>(
      `SELECT p.id::text AS id,
              p.title,
              p.description,
              p.color,
              p.share_token,
              p.creator_id::text AS creator_id,
              u.name AS creator_name,
              COUNT(pt.id)::int AS task_count,
              COUNT(pt.id) FILTER (WHERE pt.status = 'approved')::int AS approved_count,
              p.created_at,
              p.updated_at
       FROM plans p
       JOIN users u ON u.id = p.creator_id
       LEFT JOIN plan_tasks pt ON pt.plan_id = p.id
       WHERE p.id = $1
       GROUP BY p.id, u.name
       LIMIT 1`,
      [planId],
    );
    const plan = planRes.rows[0];
    if (!plan) {
      throw new NotFoundError(`Plan ${planId} not found.`);
    }

    const itemsRes = await this.pool.query<PlanTaskDto>(
      `SELECT pt.id::text AS id,
              pt.plan_id::text AS plan_id,
              pt.title,
              pt.description,
              pt.assignee_id::text AS assignee_id,
              au.name AS assignee_name,
              pt.project_id::text AS project_id,
              pr.name AS project_name,
              pt.priority,
              pt.start_date::text AS start_date,
              pt.due_date::text AS due_date,
              pt.status,
              pt.task_id::text AS task_id,
              pt.order_index,
              pt.created_at
       FROM plan_tasks pt
       LEFT JOIN users au ON au.id = pt.assignee_id
       LEFT JOIN projects pr ON pr.id = pt.project_id
       WHERE pt.plan_id = $1
       ORDER BY pt.order_index ASC, pt.id ASC`,
      [planId],
    );

    return { plan, items: itemsRes.rows };
  }

  async getPlanByShareToken(
    shareToken: string,
  ): Promise<{ plan: PlanSummaryDto; items: PlanTaskDto[] }> {
    const res = await this.pool.query<{ id: string }>(
      `SELECT id::text AS id FROM plans WHERE share_token = $1 LIMIT 1`,
      [shareToken],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError('Liên kết chia sẻ kế hoạch không tồn tại.');
    }
    return this.getPlanDetail(row.id);
  }

  async updatePlan(
    planId: string,
    input: { title?: string; description?: string | null; color?: string },
    actor: AuthenticatedUser,
  ): Promise<PlanSummaryDto> {
    await this.assertCanManagePlan(planId, actor);
    const current = (await this.getPlanDetail(planId)).plan;
    const title = input.title !== undefined ? input.title.trim() : current.title;
    if (!title) {
      throw new ValidationError('Tiêu đề kế hoạch không được để trống.');
    }

    await this.pool.query(
      `UPDATE plans
       SET title = $1, description = $2, color = $3, updated_at = NOW()
       WHERE id = $4`,
      [
        title,
        input.description !== undefined ? input.description : current.description,
        input.color ?? current.color,
        planId,
      ],
    );

    return (await this.getPlanDetail(planId)).plan;
  }

  async deletePlan(planId: string, actor: AuthenticatedUser): Promise<{ deleted: boolean }> {
    await this.assertCanManagePlan(planId, actor);
    const res = await this.pool.query(`DELETE FROM plans WHERE id = $1`, [planId]);
    return { deleted: (res.rowCount ?? 0) > 0 };
  }

  async generateShareToken(
    planId: string,
    actor: AuthenticatedUser,
    regenerate = false,
  ): Promise<{ shareToken: string }> {
    await this.assertCanManagePlan(planId, actor);
    const existing = (await this.getPlanDetail(planId)).plan;
    if (existing.share_token && !regenerate) {
      return { shareToken: existing.share_token };
    }

    const token = randomBytes(16).toString('hex');
    await this.pool.query(`UPDATE plans SET share_token = $1, updated_at = NOW() WHERE id = $2`, [
      token,
      planId,
    ]);
    return { shareToken: token };
  }

  async addPlanTask(
    planId: string,
    input: {
      title: string;
      description?: string | null;
      assigneeId?: string | null;
      projectId?: string | null;
      priority?: string;
      startDate?: string | null;
      dueDate?: string | null;
    },
    actor: AuthenticatedUser,
  ): Promise<PlanTaskDto> {
    await this.assertCanManagePlan(planId, actor);
    const title = input.title.trim();
    if (!title) {
      throw new ValidationError('Tiêu đề đầu việc không được để trống.');
    }

    const maxRes = await this.pool.query<{ next_idx: number }>(
      `SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx FROM plan_tasks WHERE plan_id = $1`,
      [planId],
    );
    const nextIdx = maxRes.rows[0]?.next_idx ?? 0;

    const ins = await this.pool.query<{ id: string }>(
      `INSERT INTO plan_tasks (
         plan_id, title, description, assignee_id, project_id, priority,
         start_date, due_date, status, order_index, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, NOW(), NOW())
       RETURNING id::text AS id`,
      [
        planId,
        title,
        input.description ?? null,
        input.assigneeId ?? null,
        input.projectId ?? null,
        input.priority ?? 'Medium',
        input.startDate ?? null,
        input.dueDate ?? null,
        nextIdx,
      ],
    );

    const detail = await this.getPlanDetail(planId);
    return detail.items.find((i) => i.id === ins.rows[0]!.id)!;
  }

  async deletePlanTask(
    planId: string,
    planTaskId: string,
    actor: AuthenticatedUser,
  ): Promise<{ deleted: boolean }> {
    await this.assertCanManagePlan(planId, actor);
    const res = await this.pool.query(
      `DELETE FROM plan_tasks WHERE id = $1 AND plan_id = $2`,
      [planTaskId, planId],
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new NotFoundError(`PlanTask ${planTaskId} not found in plan ${planId}.`);
    }
    return { deleted: true };
  }

  /**
   * Duyệt một đầu việc trong Plan và tạo thẳng thành Task thật trong Work Graph (ACID 1 transaction).
   */
  async approvePlanTask(params: {
    planId: string;
    planTaskId: string;
    projectId?: string;
    sectionId?: string;
    actor: AuthenticatedUser;
  }): Promise<{
    planTaskId: string;
    taskId: string;
    projectId: string;
    sectionId: string;
    rank: string;
  }> {
    await this.assertCanManagePlan(params.planId, params.actor);

    return this.txRunner.withTransaction(async (tx) => {
      const ptRes = await tx.query<{
        id: string;
        title: string;
        description: string | null;
        assignee_id: string | null;
        project_id: string | null;
        priority: string;
        start_date: string | null;
        due_date: string | null;
        status: string;
      }>(
        `SELECT id::text AS id,
                title,
                description,
                assignee_id::text AS assignee_id,
                project_id::text AS project_id,
                priority,
                start_date::text AS start_date,
                due_date::text AS due_date,
                status
         FROM plan_tasks
         WHERE id = $1 AND plan_id = $2
         FOR UPDATE`,
        [params.planTaskId, params.planId],
      );
      const pt = ptRes.rows[0];
      if (!pt) {
        throw new NotFoundError(`PlanTask ${params.planTaskId} not found in plan ${params.planId}.`);
      }
      if (pt.status === 'approved') {
        throw new ConflictError('Đầu việc này đã được duyệt thành task trước đó.', 'ALREADY_APPROVED');
      }

      const targetProjectId = params.projectId ?? pt.project_id;
      if (!targetProjectId) {
        throw new ValidationError('Cần chọn dự án đích (projectId) trước khi duyệt đầu việc.');
      }

      await this.rbac.assertCanEditProjectContent(params.actor, targetProjectId);

      const created = await this.orderingService.createTaskInProjectWithTx(tx, {
        workspaceId: params.actor.workspaceId,
        projectId: targetProjectId,
        title: pt.title,
        description: pt.description,
        priority: pt.priority,
        assigneeId: pt.assignee_id ?? params.actor.id,
        startAt: pt.start_date ? `${pt.start_date}T09:00:00Z` : null,
        dueAt: pt.due_date ? `${pt.due_date}T17:00:00Z` : null,
        actorId: params.actor.id,
        ...(params.sectionId ? { sectionId: params.sectionId } : {}),
      });

      await tx.query(
        `UPDATE plan_tasks
         SET status = 'approved',
             project_id = $1,
             task_id = $2,
             updated_at = NOW()
         WHERE id = $3`,
        [targetProjectId, created.taskId, pt.id],
      );

      await tx.query(`UPDATE plans SET updated_at = NOW() WHERE id = $1`, [params.planId]);

      return {
        planTaskId: pt.id,
        taskId: created.taskId,
        projectId: targetProjectId,
        sectionId: created.sectionId,
        rank: created.rank,
      };
    });
  }

  private async assertCanManagePlan(planId: string, actor: AuthenticatedUser): Promise<void> {
    const res = await this.pool.query<{ creator_id: string }>(
      `SELECT creator_id::text AS creator_id FROM plans WHERE id = $1 LIMIT 1`,
      [planId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Plan ${planId} not found.`);
    }
    if (this.rbac.isAdmin(actor) || row.creator_id === actor.id) {
      return;
    }
    throw new ForbiddenError('Chỉ người tạo kế hoạch hoặc admin mới có quyền chỉnh sửa.');
  }
}
