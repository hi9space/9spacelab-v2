"use client";

import React, { useMemo, useState } from "react";
import { Calendar, GitBranch, User } from "lucide-react";
import {
  compareRanks,
  type BoardTaskItem,
  type ProjectDependencyEdge,
  type SectionItem,
} from "@/lib/v2-api";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_WIDTH = 44;
const ROW_HEIGHT = 46;
const HEADER_HEIGHT = 44;
const SIDEBAR_WIDTH = 240;

function startOfUtcDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function formatShortDay(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

export function TimelineView(props: {
  sections: SectionItem[];
  tasks: BoardTaskItem[];
  dependencies: ProjectDependencyEdge[];
  onSelectTask: (task: BoardTaskItem) => void;
}) {
  const { sections, tasks, dependencies, onSelectTask } = props;
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);

  const orderedRows = useMemo(() => {
    const sortedSections = [...sections].sort((a, b) => compareRanks(a.rank, b.rank));
    const list: Array<{ type: "section"; section: SectionItem } | { type: "task"; task: BoardTaskItem }> = [];

    for (const sec of sortedSections) {
      list.push({ type: "section", section: sec });
      const secTasks = tasks
        .filter((t) => t.section_id === sec.id)
        .sort((a, b) => {
          const cmp = compareRanks(a.rank, b.rank);
          return cmp !== 0 ? cmp : Number(a.task_id) - Number(b.task_id);
        });
      for (const t of secTasks) {
        list.push({ type: "task", task: t });
      }
    }
    return list;
  }, [sections, tasks]);

  const { rangeStartMs, totalDays, days } = useMemo(() => {
    let minMs = Number.POSITIVE_INFINITY;
    let maxMs = Number.NEGATIVE_INFINITY;

    for (const t of tasks) {
      if (t.start_at) {
        const ms = startOfUtcDay(new Date(t.start_at).getTime());
        if (!Number.isNaN(ms)) {
          minMs = Math.min(minMs, ms);
          maxMs = Math.max(maxMs, ms);
        }
      }
      if (t.due_at) {
        const ms = startOfUtcDay(new Date(t.due_at).getTime());
        if (!Number.isNaN(ms)) {
          minMs = Math.min(minMs, ms);
          maxMs = Math.max(maxMs, ms);
        }
      }
    }

    if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) {
      const today = startOfUtcDay(Date.now());
      minMs = today - 2 * DAY_MS;
      maxMs = today + 14 * DAY_MS;
    } else {
      minMs -= 2 * DAY_MS;
      maxMs = Math.max(minMs + 14 * DAY_MS, maxMs + 4 * DAY_MS);
    }

    const total = Math.max(10, Math.round((maxMs - minMs) / DAY_MS) + 1);
    const dayList = Array.from({ length: total }, (_, idx) => minMs + idx * DAY_MS);
    return { rangeStartMs: minMs, totalDays: total, days: dayList };
  }, [tasks]);

  const timelineWidth = totalDays * DAY_WIDTH;
  const bodyHeight = Math.max(180, orderedRows.length * ROW_HEIGHT);

  const barCoords = useMemo(() => {
    const coords = new Map<
      string,
      { xLeft: number; xRight: number; yMid: number; scheduled: boolean }
    >();

    orderedRows.forEach((row, rowIndex) => {
      if (row.type !== "task") return;
      const t = row.task;
      const startRaw = t.start_at ?? t.due_at;
      const endRaw = t.due_at ?? t.start_at;
      if (!startRaw || !endRaw) return;

      const sMs = startOfUtcDay(new Date(startRaw).getTime());
      const eMs = startOfUtcDay(new Date(endRaw).getTime());
      if (Number.isNaN(sMs) || Number.isNaN(eMs)) return;

      const startOffset = (sMs - rangeStartMs) / DAY_MS;
      const spanDays = Math.max(1, (eMs - sMs) / DAY_MS + 1);
      const xLeft = startOffset * DAY_WIDTH + 4;
      const xRight = xLeft + spanDays * DAY_WIDTH - 8;
      const yMid = rowIndex * ROW_HEIGHT + ROW_HEIGHT / 2;

      coords.set(t.task_id, { xLeft, xRight, yMid, scheduled: true });
    });

    return coords;
  }, [orderedRows, rangeStartMs]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600 bg-slate-50/70">
        <div className="flex items-center gap-2 font-medium">
          <Calendar className="w-4 h-4 text-indigo-600" />
          <span>Timeline &amp; Dependency DAG ({dependencies.length} cạnh phụ thuộc)</span>
        </div>
        <span className="text-[11px] text-slate-500">
          Nhấn vào thanh task để đổi lịch trình &amp; Cascade Shift
        </span>
      </div>

      <div className="overflow-x-auto">
        <div className="flex min-w-max">
          {/* Left Sticky Sidebar */}
          <div
            className="shrink-0 border-r border-slate-200 bg-white sticky left-0 z-20"
            style={{ width: SIDEBAR_WIDTH }}
          >
            <div
              className="px-4 flex items-center text-xs font-semibold text-slate-600 border-b border-slate-200 bg-slate-50"
              style={{ height: HEADER_HEIGHT }}
            >
              Cột / Task
            </div>
            <div>
              {orderedRows.map((row) =>
                row.type === "section" ? (
                  <div
                    key={`sec-${row.section.id}`}
                    className="px-4 flex items-center gap-2 text-xs font-semibold text-slate-700 bg-slate-100/80 border-b border-slate-200/70"
                    style={{ height: ROW_HEIGHT }}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        row.section.is_done ? "bg-emerald-500" : "bg-indigo-500"
                      }`}
                    />
                    <span className="truncate">{row.section.name}</span>
                  </div>
                ) : (
                  <div
                    key={`task-${row.task.task_id}`}
                    onClick={() => onSelectTask(row.task)}
                    onMouseEnter={() => setHoveredTaskId(row.task.task_id)}
                    onMouseLeave={() => setHoveredTaskId(null)}
                    className={`px-4 flex items-center justify-between gap-2 text-xs border-b border-slate-100 cursor-pointer transition ${
                      hoveredTaskId === row.task.task_id ? "bg-indigo-50/70" : "hover:bg-slate-50"
                    }`}
                    style={{ height: ROW_HEIGHT }}
                  >
                    <span className="truncate font-medium text-slate-800">{row.task.title}</span>
                    {row.task.assignee_name && (
                      <span
                        title={row.task.assignee_name}
                        className="shrink-0 inline-flex items-center gap-1 text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded"
                      >
                        <User className="w-2.5 h-2.5" />
                        {row.task.assignee_name.split(" ").slice(-1)[0]}
                      </span>
                    )}
                  </div>
                ),
              )}
            </div>
          </div>

          {/* Timeline Grid + SVG DAG Overlay */}
          <div className="relative" style={{ width: timelineWidth }}>
            {/* Date Header */}
            <div
              className="flex border-b border-slate-200 bg-slate-50"
              style={{ height: HEADER_HEIGHT }}
            >
              {days.map((dayMs) => {
                const isToday = dayMs === startOfUtcDay(Date.now());
                return (
                  <div
                    key={dayMs}
                    style={{ width: DAY_WIDTH }}
                    className={`shrink-0 border-r border-slate-200/70 flex items-center justify-center text-[11px] font-medium ${
                      isToday ? "bg-indigo-100 text-indigo-700 font-semibold" : "text-slate-500"
                    }`}
                  >
                    {formatShortDay(dayMs)}
                  </div>
                );
              })}
            </div>

            {/* Rows Grid */}
            <div className="relative" style={{ height: bodyHeight }}>
              {/* Background vertical grid lines */}
              <div className="absolute inset-0 flex pointer-events-none">
                {days.map((dayMs) => (
                  <div
                    key={`bg-${dayMs}`}
                    style={{ width: DAY_WIDTH }}
                    className="shrink-0 border-r border-slate-100 h-full"
                  />
                ))}
              </div>

              {/* SVG Dependency Arrows */}
              <svg
                className="absolute inset-0 pointer-events-none z-10"
                width={timelineWidth}
                height={bodyHeight}
              >
                <defs>
                  <marker
                    id="dag-arrow"
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <polygon points="0 0, 7 3.5, 0 7" fill="#6366f1" />
                  </marker>
                  <marker
                    id="dag-arrow-active"
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <polygon points="0 0, 7 3.5, 0 7" fill="#e11d48" />
                  </marker>
                </defs>

                {dependencies.map((edge) => {
                  const from = barCoords.get(edge.blocking_task_id);
                  const to = barCoords.get(edge.blocked_task_id);
                  if (!from || !to) return null;

                  const isHighlighted =
                    hoveredTaskId === edge.blocking_task_id ||
                    hoveredTaskId === edge.blocked_task_id;

                  const x1 = from.xRight;
                  const y1 = from.yMid;
                  const x2 = to.xLeft;
                  const y2 = to.yMid;
                  const dx = Math.max(24, Math.abs(x2 - x1) * 0.45);
                  const pathD =
                    x2 >= x1
                      ? `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
                      : `M ${x1} ${y1} C ${x1 + 28} ${y1}, ${x2 - 28} ${y2}, ${x2} ${y2}`;

                  return (
                    <path
                      key={edge.id}
                      d={pathD}
                      fill="none"
                      stroke={isHighlighted ? "#e11d48" : "#6366f1"}
                      strokeWidth={isHighlighted ? 2.2 : 1.5}
                      strokeOpacity={isHighlighted ? 1 : 0.75}
                      markerEnd={
                        isHighlighted ? "url(#dag-arrow-active)" : "url(#dag-arrow)"
                      }
                    />
                  );
                })}
              </svg>

              {/* Task Bars */}
              {orderedRows.map((row, idx) => {
                if (row.type === "section") {
                  return (
                    <div
                      key={`grid-sec-${row.section.id}`}
                      className="w-full bg-slate-100/40 border-b border-slate-200/70"
                      style={{ height: ROW_HEIGHT }}
                    />
                  );
                }

                const coord = barCoords.get(row.task.task_id);
                const hasDep = dependencies.some(
                  (d) =>
                    d.blocking_task_id === row.task.task_id ||
                    d.blocked_task_id === row.task.task_id,
                );

                return (
                  <div
                    key={`grid-task-${row.task.task_id}`}
                    className="relative w-full border-b border-slate-100"
                    style={{ height: ROW_HEIGHT }}
                  >
                    {coord ? (
                      <button
                        type="button"
                        onClick={() => onSelectTask(row.task)}
                        onMouseEnter={() => setHoveredTaskId(row.task.task_id)}
                        onMouseLeave={() => setHoveredTaskId(null)}
                        style={{
                          left: coord.xLeft,
                          width: Math.max(DAY_WIDTH - 8, coord.xRight - coord.xLeft),
                        }}
                        className={`absolute top-2 h-[30px] rounded-lg px-2.5 text-left text-xs font-medium shadow-sm flex items-center justify-between gap-1.5 transition z-20 ${
                          hoveredTaskId === row.task.task_id
                            ? "bg-indigo-600 text-white ring-2 ring-indigo-300"
                            : "bg-indigo-500/90 hover:bg-indigo-600 text-white"
                        }`}
                      >
                        <span className="truncate">{row.task.title}</span>
                        {hasDep && <GitBranch className="w-3 h-3 shrink-0 opacity-85" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectTask(row.task)}
                        style={{ left: 8 }}
                        className="absolute top-2.5 px-2.5 py-1 rounded-md border border-dashed border-slate-300 text-[11px] text-slate-400 hover:text-indigo-600 hover:border-indigo-300 bg-white/80"
                      >
                        + Gán ngày cho &ldquo;{row.task.title}&rdquo; (row {idx + 1})
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
