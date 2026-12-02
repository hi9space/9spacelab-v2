"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, ListChecks, Plus } from "lucide-react";
import { createPlanV2, listPlansV2, V2ApiError, type PlanSummary } from "@/lib/v2-api";

export default function PlansPage() {
  const router = useRouter();
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const load = async () => {
    try {
      const res = await listPlansV2();
      setPlans(res.plans);
    } catch (err) {
      if (err instanceof V2ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    try {
      const created = await createPlanV2({ title: title.trim() });
      setTitle("");
      router.push(`/plans/${created.id}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/work" className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50">
              <ArrowLeft className="w-4 h-4 text-slate-600" />
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Kế hoạch (Plans V2)</h1>
              <p className="text-xs text-slate-500">Lập kế hoạch nháp và duyệt thẳng thành Task Work Graph</p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-2xl p-4 flex gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Tên kế hoạch mới (vd: Kế hoạch Marketing Tháng 12)..."
            className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={creating || !title.trim()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Tạo Plan
          </button>
        </form>

        {loading ? (
          <div className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        ) : plans.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Chưa có kế hoạch nào.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plans.map((p) => (
              <Link
                key={p.id}
                href={`/plans/${p.id}`}
                className="bg-white border border-slate-200 hover:border-indigo-300 rounded-2xl p-5 shadow-sm transition flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: p.color }} />
                    <span className="text-xs text-slate-500">{p.creator_name}</span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900 mt-3">{p.title}</h2>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <ListChecks className="w-3.5 h-3.5" />
                    {p.task_count} đầu việc
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Đã duyệt: {p.approved_count}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
