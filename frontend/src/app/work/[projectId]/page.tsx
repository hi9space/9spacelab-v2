"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { WorkGraphBoard } from "@/components/work/WorkGraphBoard";
import { useWorkGraphRealtime } from "@/hooks/useWorkGraphRealtime";
import {
  compareRanks,
  getProjectBoardV2,
  V2ApiError,
  type ProjectBoardResponse,
  type WorkGraphRealtimeEvent,
} from "@/lib/v2-api";

export default function ProjectWorkGraphPage() {
  const params = useParams<{ projectId: string }>();
  const router = useRouter();
  const projectId = String(params?.projectId ?? "");

  const [board, setBoard] = useState<ProjectBoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dependencyVersion, setDependencyVersion] = useState(0);

  const refreshBoard = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await getProjectBoardV2(projectId);
      setBoard(data);
      setError(null);
    } catch (err) {
      if (err instanceof V2ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }
      setError(err instanceof Error ? err.message : "Không thể tải dữ liệu dự án.");
    } finally {
      setLoading(false);
    }
  }, [projectId, router]);

  useEffect(() => {
    void refreshBoard();
  }, [refreshBoard]);

  const handleRealtimeEvent = useCallback(
    (ev: WorkGraphRealtimeEvent) => {
      if (ev.eventType === "task.dependency_added" || ev.eventType === "task.dependency_removed") {
        setDependencyVersion((v) => v + 1);
        void refreshBoard();
        return;
      }

      if (
        ev.eventType === "task.created" ||
        ev.eventType === "task.updated" ||
        ev.eventType === "task.deleted" ||
        ev.eventType === "task.dates_shifted" ||
        ev.eventType === "section.created" ||
        ev.eventType === "section.updated" ||
        ev.eventType === "section.moved"
      ) {
        void refreshBoard();
        return;
      }

      if (ev.eventType === "task.moved" || ev.eventType === "task.section_changed") {
        const payload = ev.payload as {
          taskId?: string;
          toSectionId?: string;
          rank?: string;
          rebalanced?: boolean;
        };
        if (payload.rebalanced || !payload.taskId || !payload.toSectionId || !payload.rank) {
          void refreshBoard();
          return;
        }

        setBoard((prev) => {
          if (!prev) return prev;
          const exists = prev.tasks.some((t) => t.task_id === String(payload.taskId));
          if (!exists) {
            void refreshBoard();
            return prev;
          }
          const sec = prev.sections.find((s) => s.id === String(payload.toSectionId));
          const updated = prev.tasks.map((t) =>
            t.task_id === String(payload.taskId)
              ? {
                  ...t,
                  section_id: String(payload.toSectionId),
                  rank: String(payload.rank),
                  status: sec?.name ?? t.status,
                }
              : t,
          );
          updated.sort((a, b) => compareRanks(a.rank, b.rank));
          return { ...prev, tasks: updated };
        });
      }
    },
    [refreshBoard],
  );

  const { status: realtimeStatus } = useWorkGraphRealtime({
    projectId,
    enabled: Boolean(board) && !error,
    onEvent: handleRealtimeEvent,
  });

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/work"
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
              aria-label="Quay lại"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                {board?.project?.name ?? `Project #${projectId}`}
              </h1>
              <p className="text-xs text-slate-500">
                Work Graph Board · Lexorank COLLATE &quot;C&quot; · DAG Dependencies
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-6">
        {loading && (
          <div className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse p-6" />
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {!loading && !error && board && (
          <WorkGraphBoard
            board={board}
            realtimeStatus={realtimeStatus}
            dependencyVersion={dependencyVersion}
            onBoardMutated={setBoard}
            onRefreshBoard={refreshBoard}
          />
        )}
      </div>
    </main>
  );
}
