import { CyclicDependencyError, NotFoundError, ValidationError } from '../common/errors.js';
import { appendOutboxEvent, type TransactionRunner } from '../common/outbox.js';
import { DependencyRepository } from './dependency.repository.js';
import {
  computeCascadeDateShifts,
  type ShiftedTaskDate,
  type ShiftMode,
} from './kahn-shift.js';

export interface AddDependencyInput {
  workspaceId: string | number;
  blockingTaskId: string | number;
  blockedTaskId: string | number;
  actorId: string | number | null;
}

export interface AddDependencyResult {
  id: string;
  workspaceId: string;
  blockingTaskId: string;
  blockedTaskId: string;
  alreadyExisted: boolean;
}

export interface ShiftTaskDatesInput {
  workspaceId: string | number;
  taskId: string | number;
  newStartAt: Date | string | null;
  newDueAt: Date | string | null;
  shiftMode: ShiftMode;
  actorId: string | number | null;
}

export interface ShiftTaskDatesResult {
  workspaceId: string;
  rootTaskId: string;
  shiftMode: ShiftMode;
  shiftedTasks: ShiftedTaskDate[];
}

function toNullableDate(value: Date | string | null, label: string): Date | null {
  if (value === null) return null;
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new ValidationError(`Invalid date value for ${label}.`);
  }
  return d;
}

export class DependencyGraphService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly repo = new DependencyRepository(),
  ) {}

  /**
   * Thêm quan hệ phụ thuộc `blockingTaskId -> blockedTaskId` an toàn đồng thời.
   * Sử dụng `pg_advisory_xact_lock` cấp workspace và `WITH RECURSIVE` phát hiện chu trình.
   */
  async addDependency(input: AddDependencyInput): Promise<AddDependencyResult> {
    const workspaceId = String(input.workspaceId);
    const blockingTaskId = String(input.blockingTaskId);
    const blockedTaskId = String(input.blockedTaskId);

    if (blockingTaskId === blockedTaskId) {
      throw new ValidationError(
        'A task cannot block itself.',
        'SELF_DEPENDENCY_NOT_ALLOWED',
        { taskId: blockingTaskId },
      );
    }

    return this.txRunner.withTransaction(async (tx) => {
      // Bắt buộc khóa ở cấp workspace trước khi kiểm tra DAG và ghi DB
      await this.repo.acquireWorkspaceDagLock(tx, workspaceId);

      const existingIds = await this.repo.verifyTasksExistInWorkspace(tx, workspaceId, [
        blockingTaskId,
        blockedTaskId,
      ]);
      if (!existingIds.has(blockingTaskId)) {
        throw new NotFoundError(`Blocking task ${blockingTaskId} not found in workspace ${workspaceId}.`);
      }
      if (!existingIds.has(blockedTaskId)) {
        throw new NotFoundError(`Blocked task ${blockedTaskId} not found in workspace ${workspaceId}.`);
      }

      const existingEdgeId = await this.repo.dependencyExists(
        tx,
        workspaceId,
        blockingTaskId,
        blockedTaskId,
      );
      if (existingEdgeId) {
        return {
          id: existingEdgeId,
          workspaceId,
          blockingTaskId,
          blockedTaskId,
          alreadyExisted: true,
        };
      }

      const cyclePath = await this.repo.findCyclePath(
        tx,
        workspaceId,
        blockingTaskId,
        blockedTaskId,
      );
      if (cyclePath) {
        throw new CyclicDependencyError(cyclePath);
      }

      const dependencyId = await this.repo.insertDependency(tx, {
        workspaceId,
        blockingTaskId,
        blockedTaskId,
        actorId: input.actorId,
      });

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'task_dependency',
        aggregateId: dependencyId,
        eventType: 'task.dependency_added',
        actorId: input.actorId,
        payload: {
          workspaceId,
          dependencyId,
          blockingTaskId,
          blockedTaskId,
        },
      });

      return {
        id: dependencyId,
        workspaceId,
        blockingTaskId,
        blockedTaskId,
        alreadyExisted: false,
      };
    });
  }

  /**
   * Xóa cạnh phụ thuộc giữa 2 tasks và ghi nhận outbox event trong cùng ACID transaction.
   */
  async removeDependency(input: AddDependencyInput): Promise<{ removed: boolean }> {
    const workspaceId = String(input.workspaceId);
    const blockingTaskId = String(input.blockingTaskId);
    const blockedTaskId = String(input.blockedTaskId);

    return this.txRunner.withTransaction(async (tx) => {
      await this.repo.acquireWorkspaceDagLock(tx, workspaceId);
      const deletedId = await this.repo.deleteDependency(
        tx,
        workspaceId,
        blockingTaskId,
        blockedTaskId,
      );
      if (!deletedId) {
        return { removed: false };
      }

      await appendOutboxEvent(tx, {
        workspaceId,
        aggregateType: 'task_dependency',
        aggregateId: deletedId,
        eventType: 'task.dependency_removed',
        actorId: input.actorId,
        payload: {
          workspaceId,
          dependencyId: deletedId,
          blockingTaskId,
          blockedTaskId,
        },
      });

      return { removed: true };
    });
  }

  /**
   * Cập nhật ngày cho task gốc và dịch chuyển dây chuyền các task bị chặn phía sau
   * theo Topological Sort (Kahn's Algorithm), cập nhật toàn bộ trong 1 ACID transaction.
   */
  async shiftTaskDates(input: ShiftTaskDatesInput): Promise<ShiftTaskDatesResult> {
    const workspaceId = String(input.workspaceId);
    const taskId = String(input.taskId);
    const newStartAt = toNullableDate(input.newStartAt, 'newStartAt');
    const newDueAt = toNullableDate(input.newDueAt, 'newDueAt');

    if (newStartAt !== null && newDueAt !== null && newStartAt.getTime() > newDueAt.getTime()) {
      throw new ValidationError('newStartAt must not be after newDueAt.', 'INVALID_DATE_RANGE');
    }

    return this.txRunner.withTransaction(async (tx) => {
      await this.repo.acquireWorkspaceDagLock(tx, workspaceId);

      const { nodes, edges } = await this.repo.getDownstreamSubgraphLocked(tx, workspaceId, taskId);
      if (!nodes.has(taskId)) {
        throw new NotFoundError(`Task ${taskId} not found in workspace ${workspaceId}.`);
      }

      const { shiftedTasks } = computeCascadeDateShifts({
        rootTaskId: taskId,
        newStartAt,
        newDueAt,
        shiftMode: input.shiftMode,
        nodes,
        edges,
      });

      if (shiftedTasks.length > 0) {
        await this.repo.batchUpdateTaskDates(tx, workspaceId, shiftedTasks);

        await appendOutboxEvent(tx, {
          workspaceId,
          aggregateType: 'task',
          aggregateId: taskId,
          eventType: 'task.dates_shifted',
          actorId: input.actorId,
          payload: {
            workspaceId,
            rootTaskId: taskId,
            shiftMode: input.shiftMode,
            shiftedTasks: shiftedTasks.map((t) => ({
              taskId: t.taskId,
              oldStartAt: t.oldStartAt?.toISOString() ?? null,
              newStartAt: t.newStartAt?.toISOString() ?? null,
              oldDueAt: t.oldDueAt?.toISOString() ?? null,
              newDueAt: t.newDueAt?.toISOString() ?? null,
            })),
          },
        });
      }

      return {
        workspaceId,
        rootTaskId: taskId,
        shiftMode: input.shiftMode,
        shiftedTasks,
      };
    });
  }
}
