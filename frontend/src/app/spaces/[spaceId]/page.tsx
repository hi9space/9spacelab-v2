"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, ShieldAlert } from "lucide-react";
import {
  getSpaceDetailV2,
  validateSpaceDagV2,
  V2ApiError,
  type SpaceEdgeItem,
  type SpaceNodeItem,
  type SpaceSummary,
} from "@/lib/v2-api";

export default function SpaceDetailPage() {
  const params = useParams<{ spaceId: string }>();
  const router = useRouter();
  const spaceId = String(params?.spaceId ?? "");

  const [space, setSpace] = useState<SpaceSummary | null>(null);
  const [nodes, setNodes] = useState<SpaceNodeItem[]>([]);
  const [edges, setEdges] = useState<SpaceEdgeItem[]>([]);
  const [dagCheck, setDagCheck] = useState<{
    valid: boolean;
    hasCycle: boolean;
    topologicalOrder: string[];
    cycleNodeIds: string[];
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const detail = await getSpaceDetailV2(spaceId);
      setSpace(detail.space);
      setNodes(detail.nodes);
      setEdges(detail.edges);
    } catch (err) {
      if (err instanceof V2ApiError && err.status === 401) {
        router.replace("/login");
      }
    }
  }, [spaceId, router]);

  useEffect(() => {
    if (spaceId) void load();
  }, [spaceId, load]);

  const handleValidateDag = async () => {
    const res = await validateSpaceDagV2(spaceId);
    setDagCheck(res);
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/spaces" className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50">
              <ArrowLeft className="w-4 h-4 text-slate-600" />
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">{space?.name ?? `Space #${spaceId}`}</h1>
              <p className="text-xs text-slate-500">
                {nodes.length} nodes · {edges.length} edges
              </p>
            </div>
          </div>

          <button
            onClick={() => void handleValidateDag()}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
          >
            Kiểm tra DAG (Kahn)
          </button>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {dagCheck && (
          <div
            className={`rounded-xl border p-4 text-xs ${
              dagCheck.valid
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {dagCheck.valid ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <ShieldAlert className="w-4 h-4" />
              )}
              <span>
                {dagCheck.valid
                  ? `Đồ thị hợp lệ (${dagCheck.topologicalOrder.length} nodes): ${dagCheck.topologicalOrder.join(" -> ")}`
                  : `Phát hiện chu trình tại nodes: ${dagCheck.cycleNodeIds.join(", ")}`}
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-slate-800 mb-3">Nodes ({nodes.length})</h2>
            <ul className="space-y-2 text-xs">
              {nodes.map((n) => (
                <li key={n.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono">
                  {n.node_id} [{n.type}] ({n.position_x}, {n.position_y})
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-slate-800 mb-3">Edges ({edges.length})</h2>
            <ul className="space-y-2 text-xs">
              {edges.map((e) => (
                <li key={e.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono">
                  {e.source_node_id} → {e.target_node_id}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </main>
  );
}
