"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Network, Plus } from "lucide-react";
import { createSpaceV2, listSpacesV2, V2ApiError, type SpaceSummary } from "@/lib/v2-api";

export default function SpacesPage() {
  const router = useRouter();
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");

  useEffect(() => {
    void listSpacesV2()
      .then((res) => setSpaces(res.spaces))
      .catch((err) => {
        if (err instanceof V2ApiError && err.status === 401) {
          router.replace("/login");
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const created = await createSpaceV2({ name: name.trim() });
    setName("");
    router.push(`/spaces/${created.id}`);
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <Link href="/work" className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50">
            <ArrowLeft className="w-4 h-4 text-slate-600" />
          </Link>
          <div>
            <h1 className="text-base font-semibold text-slate-900">Không gian đồ thị (Spaces V2)</h1>
            <p className="text-xs text-slate-500">Quản lý Workflow Nodes, Edges và kiểm tra DAG</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-2xl p-4 flex gap-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Tên Space mới..."
            className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={!name.trim()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Tạo Space
          </button>
        </form>

        {loading ? (
          <div className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {spaces.map((s) => (
              <Link
                key={s.id}
                href={`/spaces/${s.id}`}
                className="bg-white border border-slate-200 hover:border-indigo-300 rounded-2xl p-5 shadow-sm transition"
              >
                <div className="flex items-center justify-between">
                  <Network className="w-5 h-5 text-indigo-600" />
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                    {s.is_public ? "Public" : "Private"}
                  </span>
                </div>
                <h2 className="text-base font-semibold text-slate-900 mt-3">{s.name}</h2>
                <p className="text-xs text-slate-500 mt-2">
                  {s.node_count} nodes · {s.edge_count} edges
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
