"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  GripVertical,
  Kanban,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  User,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { RealtimeStatus } from "@/hooks/useWorkGraphRealtime";
import {
  compareRanks,
  createSectionV2,
  createTaskV2,
  moveSectionV2,
  moveTaskV2,
  renameSectionV2,
  V2ApiError,
  type BoardTaskItem,
  type ProjectBoardResponse,
  type SectionItem,
} from "@/lib/v2-api";
import { TaskDetailDrawer } from "./TaskDetailDrawer";
import { TimelineView } from "./TimelineView";

const PRIORITY_BADGE: Record<string, string> = {
  Urgent: "bg-rose-50 text-rose-700 border-rose-200",
  High: "bg-amber-50 text-amber-700 border-amber-200",
  Medium: "bg-indigo-50 text-indigo-700 border-indigo-200",
  Low: "bg-slate-100 text-slate-600 border-slate-200",
};

function SortableTaskCard(props: {
  task: BoardTaskItem;
  canEdit: boolean;
  onSelect: (task: BoardTaskItem) => void;
}) {
  const { task, canEdit, onSelect } = props;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.task_id,
    disabled: !canEdit,
    data: { type: "task", task },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={() => onSelect(task)}
      className="bg-white border border-slate-200 hover:border-indigo-300 rounded-xl p-3.5 shadow-sm cursor-pointer transition group"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {canEdit && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              onClick={(e) => e.stopPropagation()}
              className="text-slate-300 hover:text-slate-600 cursor-grab active:cursor-grabbing p-0.5 -ml-1"
              aria-label="Kéo để sắp xếp"
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}
          <span
            className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
              PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.Medium
            }`}
          >
            {task.priority}
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">
          {task.rank}
        </span>
      </div>

      <p className="text-sm font-medium text-slate-800 mt-2 group-hover:text-indigo-700">
        {task.title}
      </p>

      {(task.start_at || task.due_at || task.assignee_name) && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          {(task.start_at || task.due_at) ? (
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3 h-3" />
              <span>
                {task.start_at ? task.start_at.slice(0, 10) : "—"} →{" "}
                {task.due_at ? task.due_at.slice(0, 10) : "—"}
              </span>
            </div>
          ) : (
            <span />
          )}
          {task.assignee_name && (
            <span className="inline-flex items-center gap-1 bg-slate-100 px-1.5 py-0.5 rounded text-[10px] text-slate-600">
              <User className="w-2.5 h-2.5" />
              {task.assignee_name.split(" ").slice(-1)[0]}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function SectionColumn(props: {
  section: SectionItem;
  sectionIndex: number;
  totalSections: number;
  tasks: BoardTaskItem[];
  canEdit: boolean;
  onSelectTask: (task: BoardTaskItem) => void;
  onAddTask: (sectionId: string, title: string) => Promise<void>;
  onRenameSection: (sectionId: string, name: string) => Promise<void>;
  onMoveSection: (sectionIndex: number, delta: -1 | 1) => Promise<void>;
}) {
  const {
    section,
    sectionIndex,
    totalSections,
    tasks,
    canEdit,
    onSelectTask,
    onAddTask,
    onRenameSection,
    onMoveSection,
  } = props;
  const droppableId = `section-${section.id}`;
  const { setNodeRef, isOver } = useDroppable({
    id: droppableId,
    data: { type: "section", sectionId: section.id },
  });

  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(section.name);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || !canEdit) return;
    setCreating(true);
    try {
      await onAddTask(section.id, title);
      setNewTitle("");
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed || trimmed === section.name) {
      setEditingName(false);
      setDraftName(section.name);
      return;
    }
    await onRenameSection(section.id, trimmed);
    setEditingName(false);
  };

  return (
    <div
      ref={setNodeRef}
      className={`w-80 shrink-0 rounded-2xl border p-3.5 flex flex-col max-h-[calc(100vh-12rem)] transition ${
        isOver
          ? "bg-indigo-50/70 border-indigo-300"
          : "bg-slate-100/80 border-slate-200/80"
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-3 px-1">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              section.is_done ? "bg-emerald-500" : "bg-indigo-500"
            }`}
          />
          {editingName ? (
            <form onSubmit={handleRenameSubmit} className="flex items-center gap-1 flex-1">
              <input
                type="text"
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={() => void handleRenameSubmit({ preventDefault() {} } as React.FormEvent)}
                className="w-full rounded border border-indigo-400 bg-white px-2 py-0.5 text-xs font-semibold text-slate-800 focus:outline-none"
              />
            </form>
          ) : (
            <h3 className="text-sm font-semibold text-slate-800 truncate">{section.name}</h3>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {canEdit && !editingName && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDraftName(section.name);
                  setEditingName(true);
                }}
                className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-white/70"
                title="Đổi tên cột"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={sectionIndex === 0}
                onClick={() => void onMoveSection(sectionIndex, -1)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 disabled:opacity-25"
                title="Chuyển cột sang trái"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={sectionIndex >= totalSections - 1}
                onClick={() => void onMoveSection(sectionIndex, 1)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 disabled:opacity-25"
                title="Chuyển cột sang phải"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-white text-slate-600 border border-slate-200">
            {tasks.length}
          </span>
        </div>
      </div>

      <SortableContext
        items={tasks.map((t) => t.task_id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5 min-h-[120px]">
          {tasks.map((task) => (
            <SortableTaskCard
              key={task.task_id}
              task={task}
              canEdit={canEdit}
              onSelect={onSelectTask}
            />
          ))}
        </div>
      </SortableContext>

      {canEdit && (
        <form onSubmit={handleQuickAdd} className="mt-3 pt-2.5 border-t border-slate-200/70 flex gap-1.5">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="+ Thêm task..."
            className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-indigo-400"
          />
          <button
            type="submit"
            disabled={creating || !newTitle.trim()}
            className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white"
            aria-label="Thêm task"
          >
            <Plus className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>
  );
}

export function WorkGraphBoard(props: {
  board: ProjectBoardResponse;
  realtimeStatus: RealtimeStatus;
  dependencyVersion: number;
  onBoardMutated: (next: ProjectBoardResponse) => void;
  onRefreshBoard: () => Promise<void>;
}) {
  const { board, realtimeStatus, dependencyVersion, onBoardMutated, onRefreshBoard } = props;
  const [viewMode, setViewMode] = useState<"board" | "timeline">("board");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [newSectionName, setNewSectionName] = useState("");
  const [creatingSection, setCreatingSection] = useState(false);

  const sortedSections = useMemo(
    () => [...board.sections].sort((a, b) => compareRanks(a.rank, b.rank)),
    [board.sections],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const tasksBySection = useMemo(() => {
    const map = new Map<string, BoardTaskItem[]>();
    for (const sec of board.sections) {
      map.set(sec.id, []);
    }
    for (const task of board.tasks) {
      const list = map.get(task.section_id);
      if (list) {
        list.push(task);
      }
    }
    Array.from(map.values()).forEach((list) => {
      list.sort((a, b) => {
        const cmp = compareRanks(a.rank, b.rank);
        return cmp !== 0 ? cmp : Number(a.task_id) - Number(b.task_id);
      });
    });
    return map;
  }, [board.sections, board.tasks]);

  const activeTask = useMemo(
    () => (activeTaskId ? board.tasks.find((t) => t.task_id === activeTaskId) ?? null : null),
    [activeTaskId, board.tasks],
  );

  const selectedTask = useMemo(
    () => (selectedTaskId ? board.tasks.find((t) => t.task_id === selectedTaskId) ?? null : null),
    [selectedTaskId, board.tasks],
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const handleDragStart = (event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveTaskId(null);
    if (!board.canEdit) return;

    const { active, over } = event;
    if (!over) return;

    const draggedId = String(active.id);
    const draggedTask = board.tasks.find((t) => t.task_id === draggedId);
    if (!draggedTask) return;

    const overId = String(over.id);
    const overTask = board.tasks.find((t) => t.task_id === overId);

    let targetSectionId: string;
    if (overTask) {
      targetSectionId = overTask.section_id;
    } else if (overId.startsWith("section-")) {
      targetSectionId = overId.slice("section-".length);
    } else {
      return;
    }

    const sourceList = [...(tasksBySection.get(draggedTask.section_id) ?? [])];
    const targetList =
      draggedTask.section_id === targetSectionId
        ? sourceList
        : [...(tasksBySection.get(targetSectionId) ?? [])];

    let nextOrder: BoardTaskItem[];
    if (draggedTask.section_id === targetSectionId) {
      const oldIdx = sourceList.findIndex((t) => t.task_id === draggedId);
      const newIdx = overTask
        ? targetList.findIndex((t) => t.task_id === overTask.task_id)
        : targetList.length - 1;
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;
      nextOrder = arrayMove(sourceList, oldIdx, newIdx);
    } else {
      const withoutDragged = targetList.filter((t) => t.task_id !== draggedId);
      const insertAt = overTask
        ? withoutDragged.findIndex((t) => t.task_id === overTask.task_id)
        : withoutDragged.length;
      const movedItem: BoardTaskItem = { ...draggedTask, section_id: targetSectionId };
      nextOrder = [
        ...withoutDragged.slice(0, insertAt === -1 ? withoutDragged.length : insertAt),
        movedItem,
        ...withoutDragged.slice(insertAt === -1 ? withoutDragged.length : insertAt),
      ];
    }

    const finalIdx = nextOrder.findIndex((t) => t.task_id === draggedId);
    const prevTaskId = finalIdx > 0 ? nextOrder[finalIdx - 1]!.task_id : null;
    const nextTaskId = finalIdx < nextOrder.length - 1 ? nextOrder[finalIdx + 1]!.task_id : null;

    // Optimistic update
    const prevSnapshot = board;
    const targetSec = board.sections.find((s) => s.id === targetSectionId);
    const updatedTasks = board.tasks.map((t) =>
      t.task_id === draggedId
        ? { ...t, section_id: targetSectionId, status: targetSec?.name ?? t.status }
        : t,
    );
    onBoardMutated({ ...board, tasks: updatedTasks });

    try {
      const result = await moveTaskV2(board.projectId, draggedId, {
        targetSectionId,
        prevTaskId,
        nextTaskId,
      });

      if (result.rebalanced) {
        await onRefreshBoard();
        showToast("Đã rebalance Lexorank cột tự động.");
      } else {
        onBoardMutated({
          ...board,
          tasks: updatedTasks.map((t) =>
            t.task_id === draggedId ? { ...t, rank: result.rank } : t,
          ),
        });
      }
    } catch (err) {
      onBoardMutated(prevSnapshot);
      if (err instanceof V2ApiError && err.code === "STALE_ORDER_POSITION") {
        showToast("Thứ tự bảng vừa thay đổi từ người dùng khác — đang đồng bộ lại...");
        await onRefreshBoard();
      } else {
        showToast(err instanceof Error ? err.message : "Không thể di chuyển task.");
      }
    }
  };

  const handleAddTask = async (sectionId: string, title: string) => {
    try {
      await createTaskV2(board.projectId, { title, sectionId });
      await onRefreshBoard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể tạo task.");
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSectionName.trim();
    if (!name || !board.canEdit) return;
    setCreatingSection(true);
    try {
      await createSectionV2(board.projectId, { name });
      setNewSectionName("");
      await onRefreshBoard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể tạo cột.");
    } finally {
      setCreatingSection(false);
    }
  };

  const handleRenameSection = async (sectionId: string, name: string) => {
    try {
      await renameSectionV2(board.projectId, sectionId, { name });
      await onRefreshBoard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể đổi tên cột.");
    }
  };

  const handleMoveSection = async (sectionIndex: number, delta: -1 | 1) => {
    const targetIdx = sectionIndex + delta;
    if (targetIdx < 0 || targetIdx >= sortedSections.length) return;
    const moving = sortedSections[sectionIndex];
    if (!moving) return;

    const reordered = arrayMove(sortedSections, sectionIndex, targetIdx);
    const prevSectionId = targetIdx > 0 ? reordered[targetIdx - 1]!.id : null;
    const nextSectionId =
      targetIdx < reordered.length - 1 ? reordered[targetIdx + 1]!.id : null;

    try {
      await moveSectionV2(board.projectId, moving.id, { prevSectionId, nextSectionId });
      await onRefreshBoard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể sắp xếp lại cột.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Status & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("board")}
              className={`px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition ${
                viewMode === "board"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode("timeline")}
              className={`px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition ${
                viewMode === "timeline"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <GanttChart className="w-3.5 h-3.5" />
              Timeline (DAG)
            </button>
          </div>

          {!board.canEdit && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
              <Lock className="w-3.5 h-3.5" />
              Chỉ xem (Viewer)
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              realtimeStatus === "ws" || realtimeStatus === "sse"
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-slate-100 text-slate-600 border-slate-200"
            }`}
          >
            {realtimeStatus === "ws" || realtimeStatus === "sse" ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            Realtime:{" "}
            {realtimeStatus === "ws"
              ? "WebSocket"
              : realtimeStatus === "sse"
                ? "SSE"
                : realtimeStatus}
          </span>
        </div>

        <button
          onClick={() => void onRefreshBoard()}
          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Làm mới
        </button>
      </div>

      {toastMsg && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-800">
          {toastMsg}
        </div>
      )}

      {viewMode === "timeline" ? (
        <TimelineView
          sections={sortedSections}
          tasks={board.tasks}
          dependencies={board.dependencies ?? []}
          onSelectTask={(task) => setSelectedTaskId(task.task_id)}
        />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex gap-4 overflow-x-auto pb-4 items-start">
            {sortedSections.map((section, idx) => (
              <SectionColumn
                key={section.id}
                section={section}
                sectionIndex={idx}
                totalSections={sortedSections.length}
                tasks={tasksBySection.get(section.id) ?? []}
                canEdit={board.canEdit}
                onSelectTask={(task) => setSelectedTaskId(task.task_id)}
                onAddTask={handleAddTask}
                onRenameSection={handleRenameSection}
                onMoveSection={handleMoveSection}
              />
            ))}

            {board.canEdit && (
              <form
                onSubmit={handleCreateSection}
                className="w-72 shrink-0 rounded-2xl border border-dashed border-slate-300 bg-white/70 p-3.5 space-y-2"
              >
                <p className="text-xs font-medium text-slate-600">+ Thêm cột mới</p>
                <input
                  type="text"
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  placeholder="Tên cột (vd: Kiểm duyệt)..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-indigo-400"
                />
                <button
                  type="submit"
                  disabled={creatingSection || !newSectionName.trim()}
                  className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-medium"
                >
                  {creatingSection ? "Đang tạo..." : "Tạo cột"}
                </button>
              </form>
            )}
          </div>

          <DragOverlay>
            {activeTask ? (
              <div className="w-72 bg-white border-2 border-indigo-400 rounded-xl p-3.5 shadow-xl rotate-1">
                <p className="text-sm font-medium text-slate-900">{activeTask.title}</p>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {selectedTask && (
        <TaskDetailDrawer
          task={selectedTask}
          allTasks={board.tasks}
          members={board.members ?? []}
          canEdit={board.canEdit}
          dependencyVersion={dependencyVersion}
          onClose={() => setSelectedTaskId(null)}
          onRefreshBoard={onRefreshBoard}
        />
      )}
    </div>
  );
}
