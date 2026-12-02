import { CyclicDependencyError, ValidationError } from '../common/errors.js';

export type ShiftMode = 'MAINTAIN_BUFFER' | 'CONSUME_BUFFER';

export interface TaskNodeDates {
  id: string;
  startAt: Date | null;
  dueAt: Date | null;
}

export interface DagEdge {
  blockingTaskId: string;
  blockedTaskId: string;
}

export interface ShiftedTaskDate {
  taskId: string;
  oldStartAt: Date | null;
  newStartAt: Date | null;
  oldDueAt: Date | null;
  newDueAt: Date | null;
}

export interface ComputeCascadeShiftInput {
  rootTaskId: string;
  newStartAt: Date | null;
  newDueAt: Date | null;
  shiftMode: ShiftMode;
  nodes: ReadonlyMap<string, TaskNodeDates>;
  edges: readonly DagEdge[];
}

function sameDate(a: Date | null, b: Date | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.getTime() === b.getTime();
}

/**
 * Thuật toán Topological Sort (Kahn's Algorithm) tính toán dịch chuyển lịch trình trên DAG downstream.
 * Bảo đảm mỗi nút (kể cả nút hội tụ D trong Diamond DAG A->B, A->C, B->D, C->D)
 * chỉ được tính toán lại đúng 1 lần theo ràng buộc trễ nhất.
 */
export function computeCascadeDateShifts(input: ComputeCascadeShiftInput): {
  shiftedTasks: ShiftedTaskDate[];
  evaluationCounts: Map<string, number>;
} {
  const { rootTaskId, newStartAt, newDueAt, shiftMode, nodes, edges } = input;
  const rootOld = nodes.get(rootTaskId);
  if (!rootOld) {
    throw new ValidationError(`Root task ${rootTaskId} not found in downstream subgraph.`);
  }
  if (newStartAt !== null && newDueAt !== null && newStartAt.getTime() > newDueAt.getTime()) {
    throw new ValidationError('newStartAt must be less than or equal to newDueAt.');
  }

  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const id of nodes.keys()) {
    outgoing.set(id, []);
    inDegree.set(id, 0);
  }

  for (const edge of edges) {
    if (!nodes.has(edge.blockingTaskId) || !nodes.has(edge.blockedTaskId)) {
      continue;
    }
    outgoing.get(edge.blockingTaskId)!.push(edge.blockedTaskId);
    inDegree.set(edge.blockedTaskId, (inDegree.get(edge.blockedTaskId) ?? 0) + 1);
  }

  if ((inDegree.get(rootTaskId) ?? 0) > 0) {
    throw new CyclicDependencyError([rootTaskId], 'Cycle detected involving root task.');
  }

  const computed = new Map<string, { startAt: Date | null; dueAt: Date | null }>();
  const candidateStartMs = new Map<string, number>();
  const evaluationCounts = new Map<string, number>();

  computed.set(rootTaskId, { startAt: newStartAt, dueAt: newDueAt });
  evaluationCounts.set(rootTaskId, 1);

  const queue: string[] = [rootTaskId];
  let head = 0;

  while (head < queue.length) {
    const u = queue[head++]!;
    const uOld = nodes.get(u)!;
    const uNew = computed.get(u)!;

    for (const v of outgoing.get(u) ?? []) {
      const vOld = nodes.get(v)!;

      // Tính ràng buộc thời gian từ u lên v nếu u có dueAt và v có ít nhất 1 mốc thời gian
      if (
        uNew.dueAt !== null &&
        uOld.dueAt !== null &&
        (vOld.startAt !== null || vOld.dueAt !== null)
      ) {
        const vOldStartMs =
          vOld.startAt !== null ? vOld.startAt.getTime() : vOld.dueAt!.getTime();
        const uOldDueMs = uOld.dueAt.getTime();
        const uNewDueMs = uNew.dueAt.getTime();

        let requiredStartMs = vOldStartMs;

        if (shiftMode === 'CONSUME_BUFFER') {
          if (uNewDueMs > vOldStartMs) {
            requiredStartMs = uNewDueMs;
          }
        } else {
          // MAINTAIN_BUFFER: giữ nguyên khoảng cách thời gian ban đầu giữa u.dueAt và v.startAt
          const initialBufferMs = vOldStartMs - uOldDueMs;
          const shiftedFromU = uNewDueMs + initialBufferMs;
          if (shiftedFromU > vOldStartMs) {
            requiredStartMs = shiftedFromU;
          }
        }

        const prevCandidate = candidateStartMs.get(v) ?? vOldStartMs;
        if (requiredStartMs > prevCandidate) {
          candidateStartMs.set(v, requiredStartMs);
        } else if (!candidateStartMs.has(v)) {
          candidateStartMs.set(v, prevCandidate);
        }
      }

      const nextDeg = (inDegree.get(v) ?? 0) - 1;
      inDegree.set(v, nextDeg);

      // Chỉ khi tất cả nút cha trong subgraph đã xử lý xong mới chốt ngày của v đúng 1 lần
      if (nextDeg === 0) {
        evaluationCounts.set(v, (evaluationCounts.get(v) ?? 0) + 1);

        let vNewStart: Date | null = vOld.startAt;
        let vNewDue: Date | null = vOld.dueAt;

        const chosenStartMs = candidateStartMs.get(v);
        if (chosenStartMs !== undefined) {
          if (vOld.startAt !== null && vOld.dueAt !== null) {
            const durationMs = Math.max(0, vOld.dueAt.getTime() - vOld.startAt.getTime());
            vNewStart = new Date(chosenStartMs);
            vNewDue = new Date(chosenStartMs + durationMs);
          } else if (vOld.dueAt !== null && vOld.startAt === null) {
            vNewStart = null;
            vNewDue = new Date(chosenStartMs);
          } else if (vOld.startAt !== null && vOld.dueAt === null) {
            vNewStart = new Date(chosenStartMs);
            vNewDue = null;
          }
        }

        computed.set(v, { startAt: vNewStart, dueAt: vNewDue });
        queue.push(v);
      }
    }
  }

  if (queue.length < nodes.size) {
    throw new CyclicDependencyError([rootTaskId], 'Cycle detected during topological traversal.');
  }

  const shiftedTasks: ShiftedTaskDate[] = [];
  for (const taskId of queue) {
    const oldDates = nodes.get(taskId)!;
    const newDates = computed.get(taskId)!;

    if (!sameDate(oldDates.startAt, newDates.startAt) || !sameDate(oldDates.dueAt, newDates.dueAt)) {
      shiftedTasks.push({
        taskId,
        oldStartAt: oldDates.startAt,
        newStartAt: newDates.startAt,
        oldDueAt: oldDates.dueAt,
        newDueAt: newDates.dueAt,
      });
    }
  }

  return { shiftedTasks, evaluationCounts };
}
