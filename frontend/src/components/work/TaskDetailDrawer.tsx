"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calendar, GitBranch, Plus, Save, Trash2, X } from "lucide-react";
import {
  addTaskDependencyV2,
  deleteTaskV2,
  getTaskDependenciesV2,
  removeTaskDependencyV2,
  shiftTaskDatesV2,
  updateTaskV2,
  V2ApiError,
  type BoardTaskItem,
  type ProjectMemberItem,
  type ShiftDatesResponse,
  type ShiftMode,
  type TaskDependenciesResponse,
} from "@/lib/v2-api";

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localValueToIso(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function TaskDetailDrawer(props: {
  task: BoardTaskItem;
  allTasks: BoardTaskItem[];
  members: ProjectMemberItem[];
  canEdit: boolean;
  dependencyVersion: number;
  onClose: () => void;
  onRefreshBoard: () => Promise<void>;
}) {
  const { task, allTasks, members, canEdit, dependencyVersion, onClose, onRefreshBoard } = props;

  const [editTitle, setEditTitle] = useState(task.title);
  const [editDescription, setEditDescription] = useState(task.description ?? "");
  const [editPriority, setEditPriority] = useState<"Low" | "Medium" | "High" | "Urgent">(
    (task.priority as "Low" | "Medium" | "High" | "Urgent") || "Medium",
  );
  const [editAssigneeId, setEditAssigneeId] = useState(task.assignee_id ?? "");
  const [savingTask, setSavingTask] = useState(false);
  const [saveTaskMsg, setSaveTaskMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingTask, setDeletingTask] = useState(false);

  const [deps, setDeps] = useState<TaskDependenciesResponse | null>(null);
  const [loadingDeps, setLoadingDeps] = useState(true);
  const [depError, setDepError] = useState<{ message: string; cyclePath?: string[] } | null>(null);

  const [targetTaskId, setTargetTaskId] = useState("");
  const [depDirection, setDepDirection] = useState<"blocked_by" | "blocking">("blocked_by");
  const [submittingDep, setSubmittingDep] = useState(false);

  const [startAtInput, setStartAtInput] = useState(() => toDatetimeLocalValue(task.start_at));
  const [dueAtInput, setDueAtInput] = useState(() => toDatetimeLocalValue(task.due_at));
  const [shiftMode, setShiftMode] = useState<ShiftMode>("MAINTAIN_BUFFER");
  const [shiftLoading, setShiftLoading] = useState(false);
  const [shiftResult, setShiftResult] = useState<ShiftDatesResponse | null>(null);
  const [shiftError, setShiftError] = useState<string | null>(null);

  useEffect(() => {
    setEditTitle(task.title);
    setEditDescription(task.description ?? "");
    setEditPriority((task.priority as "Low" | "Medium" | "High" | "Urgent") || "Medium");
    setEditAssigneeId(task.assignee_id ?? "");
    setSaveTaskMsg(null);
    setConfirmDelete(false);
    setStartAtInput(toDatetimeLocalValue(task.start_at));
    setDueAtInput(toDatetimeLocalValue(task.due_at));
    setShiftResult(null);
    setShiftError(null);
  }, [task.task_id, task.title, task.description, task.priority, task.assignee_id, task.start_at, task.due_at]);

  const titleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of allTasks) {
      map.set(item.task_id, item.title);
    }
    return map;
  }, [allTasks]);

  const candidateTasks = useMemo(
    () => allTasks.filter((t) => t.task_id !== task.task_id),
    [allTasks, task.task_id],
  );

  const loadDeps = useCallback(async () => {
    setLoadingDeps(true);
    setDepError(null);
    try {
      const data = await getTaskDependenciesV2(task.task_id);
      setDeps(data);
    } catch (err) {
      setDepError({
        message: err instanceof Error ? err.message : "Không tải được danh sách phụ thuộc.",
      });
    } finally {
      setLoadingDeps(false);
    }
  }, [task.task_id]);

  useEffect(() => {
    void loadDeps();
  }, [loadDeps, dependencyVersion]);

  const handleAddDep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTaskId || !canEdit) return;
    setSubmittingDep(true);
    setDepError(null);
    try {
      await addTaskDependencyV2(
        task.task_id,
        depDirection === "blocked_by"
          ? { blockingTaskId: targetTaskId }
          : { blockedTaskId: targetTaskId },
      );
      setTargetTaskId("");
      await loadDeps();
    } catch (err) {
      if (err instanceof V2ApiError) {
        setDepError({
          message: err.message,
          ...(err.cyclePath ? { cyclePath: err.cyclePath } : {}),
        });
      } else {
        setDepError({ message: "Không thể thêm quan hệ phụ thuộc." });
      }
    } finally {
      setSubmittingDep(false);
    }
  };

  const handleRemoveDep = async (otherId: string, direction: "blocking" | "blocked_by") => {
    if (!canEdit) return;
    setDepError(null);
    try {
      await removeTaskDependencyV2(task.task_id, otherId, direction);
      await loadDeps();
    } catch (err) {
      setDepError({
        message: err instanceof Error ? err.message : "Không thể gỡ bỏ quan hệ phụ thuộc.",
      });
    }
  };

  const handleSaveTaskDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !editTitle.trim()) return;
    setSavingTask(true);
    setSaveTaskMsg(null);
    try {
      await updateTaskV2(task.task_id, {
        title: editTitle.trim(),
        description: editDescription.trim() ? editDescription : null,
        priority: editPriority,
        assigneeId: editAssigneeId ? editAssigneeId : null,
      });
      await onRefreshBoard();
      setSaveTaskMsg("Đã lưu thay đổi task.");
    } catch (err) {
      setSaveTaskMsg(err instanceof Error ? err.message : "Không thể cập nhật task.");
    } finally {
      setSavingTask(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!canEdit) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeletingTask(true);
    try {
      await deleteTaskV2(task.task_id);
      await onRefreshBoard();
      onClose();
    } catch (err) {
      setSaveTaskMsg(err instanceof Error ? err.message : "Không thể xóa task.");
      setDeletingTask(false);
    }
  };

  const handleShiftDates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setShiftLoading(true);
    setShiftError(null);
    try {
      const result = await shiftTaskDatesV2(task.task_id, {
        newStartAt: localValueToIso(startAtInput),
        newDueAt: localValueToIso(dueAtInput),
        shiftMode,
      });
      setShiftResult(result);
      await onRefreshBoard();
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : "Không thể cập nhật lịch trình.");
    } finally {
      setShiftLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]">
      <div className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">#{task.task_id}</span>
              <span>rank: <code className="text-indigo-600">{task.rank}</code></span>
              <span>· {task.status}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1">{task.title}</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Task Detail Edit Form */}
          <form onSubmit={handleSaveTaskDetails} className="space-y-3 pb-4 border-b border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tiêu đề</label>
              <input
                type="text"
                disabled={!canEdit}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Mô tả</label>
              <textarea
                rows={2}
                disabled={!canEdit}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                placeholder="Ghi chú chi tiết công việc..."
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Độ ưu tiên</label>
                <select
                  disabled={!canEdit}
                  value={editPriority}
                  onChange={(e) =>
                    setEditPriority(e.target.value as "Low" | "Medium" | "High" | "Urgent")
                  }
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white disabled:bg-slate-100"
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Người phụ trách</label>
                <select
                  disabled={!canEdit}
                  value={editAssigneeId}
                  onChange={(e) => setEditAssigneeId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white disabled:bg-slate-100"
                >
                  <option value="">Chưa gán</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {saveTaskMsg && (
              <p className="text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                {saveTaskMsg}
              </p>
            )}

            {canEdit && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="submit"
                  disabled={savingTask}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingTask ? "Đang lưu..." : "Lưu chi tiết"}
                </button>

                <button
                  type="button"
                  disabled={deletingTask}
                  onClick={() => void handleDeleteTask()}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition ${
                    confirmDelete
                      ? "bg-rose-600 text-white border-rose-600 hover:bg-rose-700"
                      : "bg-white text-rose-600 border-rose-200 hover:bg-rose-50"
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingTask ? "Đang xóa..." : confirmDelete ? "Xác nhận xóa?" : "Xóa task"}
                </button>
              </div>
            )}
          </form>

          {/* Dependency Graph Section */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <GitBranch className="w-4 h-4 text-indigo-600" />
              <h3>Quan hệ phụ thuộc (DAG Dependencies)</h3>
            </div>

            {depError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{depError.message}</span>
                </div>
                {depError.cyclePath && depError.cyclePath.length > 0 && (
                  <div className="font-mono bg-white/80 rounded px-2 py-1 text-[11px] border border-rose-200">
                    Chu trình:{" "}
                    {depError.cyclePath
                      .map((id) => `${titleById.get(id) ?? "Task"} (#${id})`)
                      .join(" → ")}
                  </div>
                )}
              </div>
            )}

            {loadingDeps ? (
              <p className="text-xs text-slate-400">Đang tải dependencies...</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-xs font-medium text-slate-600 mb-2">
                    Bị chặn bởi ({deps?.blockedBy.length ?? 0})
                  </p>
                  {deps?.blockedBy.length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có task chặn.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {deps?.blockedBy.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2 text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="truncate">{item.title}</span>
                          {canEdit && (
                            <button
                              onClick={() => void handleRemoveDep(item.id, "blocked_by")}
                              className="text-slate-400 hover:text-rose-600"
                              title="Gỡ phụ thuộc"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-xs font-medium text-slate-600 mb-2">
                    Đang chặn ({deps?.blocking.length ?? 0})
                  </p>
                  {deps?.blocking.length === 0 ? (
                    <p className="text-xs text-slate-400">Không chặn task nào.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {deps?.blocking.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2 text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="truncate">{item.title}</span>
                          {canEdit && (
                            <button
                              onClick={() => void handleRemoveDep(item.id, "blocking")}
                              className="text-slate-400 hover:text-rose-600"
                              title="Gỡ phụ thuộc"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {canEdit && candidateTasks.length > 0 && (
              <form onSubmit={handleAddDep} className="flex flex-wrap gap-2 pt-1">
                <select
                  value={depDirection}
                  onChange={(e) => setDepDirection(e.target.value as "blocked_by" | "blocking")}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
                >
                  <option value="blocked_by">Bị chặn bởi</option>
                  <option value="blocking">Đang chặn</option>
                </select>
                <select
                  value={targetTaskId}
                  onChange={(e) => setTargetTaskId(e.target.value)}
                  className="flex-1 min-w-[160px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
                  required
                >
                  <option value="">Chọn task...</option>
                  {candidateTasks.map((t) => (
                    <option key={t.task_id} value={t.task_id}>
                      #{t.task_id} — {t.title}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={submittingDep || !targetTaskId}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Thêm
                </button>
              </form>
            )}
          </section>

          {/* Cascade Rescheduling Section */}
          <section className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Calendar className="w-4 h-4 text-emerald-600" />
              <h3>Lịch trình & Dịch chuyển dây chuyền (Kahn Sort)</h3>
            </div>

            {shiftError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {shiftError}
              </div>
            )}

            <form onSubmit={handleShiftDates} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Bắt đầu (`startAt`)
                  </label>
                  <input
                    type="datetime-local"
                    disabled={!canEdit}
                    value={startAtInput}
                    onChange={(e) => setStartAtInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Hạn chót (`dueAt`)
                  </label>
                  <input
                    type="datetime-local"
                    disabled={!canEdit}
                    value={dueAtInput}
                    onChange={(e) => setDueAtInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                  />
                </div>
              </div>

              {canEdit && (
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label
                      className={`border rounded-xl p-2.5 cursor-pointer ${
                        shiftMode === "MAINTAIN_BUFFER"
                          ? "border-indigo-500 bg-indigo-50/50"
                          : "border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="shiftMode"
                        value="MAINTAIN_BUFFER"
                        checked={shiftMode === "MAINTAIN_BUFFER"}
                        onChange={() => setShiftMode("MAINTAIN_BUFFER")}
                        className="mr-1.5"
                      />
                      <span className="font-medium">MAINTAIN_BUFFER</span>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Giữ nguyên khoảng đệm tới task sau
                      </p>
                    </label>
                    <label
                      className={`border rounded-xl p-2.5 cursor-pointer ${
                        shiftMode === "CONSUME_BUFFER"
                          ? "border-indigo-500 bg-indigo-50/50"
                          : "border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="shiftMode"
                        value="CONSUME_BUFFER"
                        checked={shiftMode === "CONSUME_BUFFER"}
                        onChange={() => setShiftMode("CONSUME_BUFFER")}
                        className="mr-1.5"
                      />
                      <span className="font-medium">CONSUME_BUFFER</span>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Chỉ đẩy task sau khi bị chồng lấn
                      </p>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={shiftLoading}
                    className="w-full py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium transition"
                  >
                    {shiftLoading
                      ? "Đang tính toán DAG..."
                      : "Cập nhật ngày & Dịch chuyển Downstream"}
                  </button>
                </>
              )}
            </form>

            {shiftResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1.5">
                <p className="font-semibold">
                  Đã cập nhật {shiftResult.shiftedTasks.length} task trong 1 ACID Transaction:
                </p>
                <ul className="space-y-1">
                  {shiftResult.shiftedTasks.map((s) => (
                    <li key={s.taskId} className="font-mono text-[11px]">
                      • {titleById.get(s.taskId) ?? `Task #${s.taskId}`}:{" "}
                      {s.newStartAt?.slice(0, 10) ?? "—"} → {s.newDueAt?.slice(0, 10) ?? "—"}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
