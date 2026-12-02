import { describe, expect, it } from 'vitest';
import { computeCascadeDateShifts, type TaskNodeDates } from '../src/dependencies/kahn-shift.js';

const day = (d: number) => new Date(Date.UTC(2026, 10, d, 9, 0, 0));

describe("Kahn's Topological Sort cascade shift (Diamond DAG)", () => {
  function buildDiamond(): { nodes: Map<string, TaskNodeDates>; edges: Array<{ blockingTaskId: string; blockedTaskId: string }> } {
    // A (Day 1..3) -> B (Day 4..8), A -> C (Day 4..5), B -> D (Day 9..11), C -> D (Day 9..11)
    const nodes = new Map<string, TaskNodeDates>([
      ['A', { id: 'A', startAt: day(1), dueAt: day(3) }],
      ['B', { id: 'B', startAt: day(4), dueAt: day(8) }],
      ['C', { id: 'C', startAt: day(4), dueAt: day(5) }],
      ['D', { id: 'D', startAt: day(9), dueAt: day(11) }],
    ]);
    const edges = [
      { blockingTaskId: 'A', blockedTaskId: 'B' },
      { blockingTaskId: 'A', blockedTaskId: 'C' },
      { blockingTaskId: 'B', blockedTaskId: 'D' },
      { blockingTaskId: 'C', blockedTaskId: 'D' },
    ];
    return { nodes, edges };
  }

  it('evaluates convergent node D exactly once using the latest parent constraint in MAINTAIN_BUFFER mode', () => {
    const { nodes, edges } = buildDiamond();

    // Đẩy A từ Day 1..3 sang Day 5..7 (+4 ngày)
    const { shiftedTasks, evaluationCounts } = computeCascadeDateShifts({
      rootTaskId: 'A',
      newStartAt: day(5),
      newDueAt: day(7),
      shiftMode: 'MAINTAIN_BUFFER',
      nodes,
      edges,
    });

    // Quan trọng: D chỉ được chốt đúng 1 lần dù có 2 đường đi (A->B->D và A->C->D)
    expect(evaluationCounts.get('A')).toBe(1);
    expect(evaluationCounts.get('B')).toBe(1);
    expect(evaluationCounts.get('C')).toBe(1);
    expect(evaluationCounts.get('D')).toBe(1);

    const byId = new Map(shiftedTasks.map((t) => [t.taskId, t]));
    // B ban đầu buffer +1 ngày sau A -> Day 8..12
    expect(byId.get('B')?.newStartAt?.toISOString()).toBe(day(8).toISOString());
    expect(byId.get('B')?.newDueAt?.toISOString()).toBe(day(12).toISOString());
    // C ban đầu buffer +1 ngày sau A -> Day 8..9
    expect(byId.get('C')?.newStartAt?.toISOString()).toBe(day(8).toISOString());
    expect(byId.get('C')?.newDueAt?.toISOString()).toBe(day(9).toISOString());
    // D ban đầu: buffer sau B là +1 ngày (9-8), buffer sau C là +4 ngày (9-5)
    // Nhánh B->D đề xuất 12+1 = Day 13; nhánh C->D đề xuất 9+4 = Day 13; nếu khác buffer sẽ lấy max
    expect(byId.get('D')?.newStartAt?.toISOString()).toBe(day(13).toISOString());
    expect(byId.get('D')?.newDueAt?.toISOString()).toBe(day(15).toISOString());
  });

  it('consumes slack buffer before shifting downstream tasks in CONSUME_BUFFER mode', () => {
    // A (1..3) -> B (6..7, dư buffer 3 ngày), A -> C (3..4, buffer 0 ngày), B -> D (8..10), C -> D (8..10)
    const nodes = new Map<string, TaskNodeDates>([
      ['A', { id: 'A', startAt: day(1), dueAt: day(3) }],
      ['B', { id: 'B', startAt: day(6), dueAt: day(7) }],
      ['C', { id: 'C', startAt: day(3), dueAt: day(4) }],
      ['D', { id: 'D', startAt: day(8), dueAt: day(10) }],
    ]);
    const edges = [
      { blockingTaskId: 'A', blockedTaskId: 'B' },
      { blockingTaskId: 'A', blockedTaskId: 'C' },
      { blockingTaskId: 'B', blockedTaskId: 'D' },
      { blockingTaskId: 'C', blockedTaskId: 'D' },
    ];

    // Đẩy A sang 3..5 (+2 ngày): B bắt đầu Day 6 >= Day 5 nên B KHÔNG đổi; C bắt đầu Day 3 < Day 5 nên C dịch sang 5..6;
    // D bắt đầu Day 8 >= 6 (từ C) và >= 7 (từ B) nên D cũng KHÔNG đổi!
    const res1 = computeCascadeDateShifts({
      rootTaskId: 'A',
      newStartAt: day(3),
      newDueAt: day(5),
      shiftMode: 'CONSUME_BUFFER',
      nodes,
      edges,
    });
    const map1 = new Map(res1.shiftedTasks.map((t) => [t.taskId, t]));
    expect(map1.has('B')).toBe(false);
    expect(map1.get('C')?.newStartAt?.toISOString()).toBe(day(5).toISOString());
    expect(map1.get('C')?.newDueAt?.toISOString()).toBe(day(6).toISOString());
    expect(map1.has('D')).toBe(false);

    // Đẩy A sang 7..9 (+6 ngày): B bị lấn sang 9..10 -> đẩy D sang 10..12; C bị lấn sang 9..10 -> D lấy max = 10..12
    const res2 = computeCascadeDateShifts({
      rootTaskId: 'A',
      newStartAt: day(7),
      newDueAt: day(9),
      shiftMode: 'CONSUME_BUFFER',
      nodes,
      edges,
    });
    const map2 = new Map(res2.shiftedTasks.map((t) => [t.taskId, t]));
    expect(map2.get('D')?.newStartAt?.toISOString()).toBe(day(10).toISOString());
    expect(map2.get('D')?.newDueAt?.toISOString()).toBe(day(12).toISOString());
    expect(res2.evaluationCounts.get('D')).toBe(1);
  });
});
