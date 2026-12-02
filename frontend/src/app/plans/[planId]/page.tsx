"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Plus, Share2, Trash2 } from "lucide-react";
import {
  addPlanTaskV2,
  approvePlanTaskV2,
  deletePlanTaskV2,
  generatePlanShareV2,
  getPlanDetailV2,
  listProjectsV2,
  V2ApiError,
  type PlanSummary,
  type PlanTaskItem,
  type ProjectSummary,
} from "@/lib/v2-api";

export default function PlanDetailPage() {
  const params = useParams<{ planId: string }>();
  const router = useRouter();
  const planId = String(params?.planId ?? "");

  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [items, setItems] = useState<PlanTaskItem[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [detail, projRes] = await Promise.all([getPlanDetailV2(planId), listProjectsV2()]);
      setPlan(detail.plan);
      setItems(detail.items);
      setProjects(projRes.projects);
      if (!selectedProjectId && projRes.projects[0]) {
        setSelectedProjectId(projRes.projects[0].id);
      }
      setErrorMsg(null);
    } catch (err) {
      if (err instanceof V2ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : "Không tải được chi tiết Plan.");
    } finally {
      setLoading(false);
    }
  }, [planId, router, selectedProjectId]);

  useEffect(() => {
    if (planId) void load();
  }, [planId, load]);

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setErrorMsg(null);
    try {
      await addPlanTaskV2(planId, {
        title: newTitle.trim(),
        projectId: selectedProjectId || null,
      });
      setNewTitle("");
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể thêm đầu việc.");
    }
  };

  const handleApprove = async (item: PlanTaskItem) => {
    const projectId = item.project_id ?? selectedProjectId;
    if (!projectId) {
      setErrorMsg("Vui lòng chọn dự án đích trước khi duyệt.");
      return;
    }
    setErrorMsg(null);
    try {
      await approvePlanTaskV2(planId, item.id, { projectId });
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể duyệt đầu việc.");
    }
  };

  const handleShare = async () => {
    const res = await generatePlanShareV2(planId);
    setShareMsg(`Share token: ${res.shareToken} (API: /api/v2/public/plans/${res.shareToken})`);
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/plans" className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50">
              <ArrowLeft className="w-4 h-4 text-slate-600" />
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">{plan?.title ?? `Plan #${planId}`}</h1>
              <p className="text-xs text-slate-500">
                {items.length} đầu việc · Đã duyệt: {plan?.approved_count ?? 0}
              </p>
            </div>
          </div>

          <button
            onClick={() => void handleShare()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            Tạo link chia sẻ
          </button>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-5">
        {shareMsg && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-800 font-mono">
            {shareMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleAddItem} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap gap-3">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Thêm đầu việc dự kiến..."
            className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
          >
            <option value="">Chọn dự án đích...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Thêm
          </button>
        </form>

        {loading ? (
          <div className="h-40 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {items.map((item) => (
              <div key={item.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-900">{item.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {item.project_name ? `Dự án: ${item.project_name}` : "Chưa gắn dự án"} ·{" "}
                    {item.priority}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {item.status === "approved" && item.project_id ? (
                    <Link
                      href={`/work/${item.project_id}`}
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-medium inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Task #{item.task_id}
                    </Link>
                  ) : (
                    <>
                      <button
                        onClick={() => void handleApprove(item)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                      >
                        Duyệt thành Task
                      </button>
                      <button
                        onClick={() => void deletePlanTaskV2(planId, item.id).then(load)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                        title="Xóa"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
