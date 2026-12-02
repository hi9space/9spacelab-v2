"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FolderKanban, LogOut, Shield, Sparkles } from "lucide-react";
import {
  getMeV2,
  listProjectsV2,
  logoutV2,
  V2ApiError,
  type AuthenticatedUser,
  type ProjectSummary,
} from "@/lib/v2-api";

export default function WorkProjectsPage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [meRes, projRes] = await Promise.all([getMeV2(), listProjectsV2()]);
        if (!active) return;
        setUser(meRes.user);
        setProjects(projRes.projects);
      } catch (err) {
        if (!active) return;
        if (err instanceof V2ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        setError(err instanceof Error ? err.message : "Không thể tải danh sách dự án.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = async () => {
    await logoutV2();
    router.replace("/login");
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-slate-900">9space Work Graph V2</h1>
                <p className="text-xs text-slate-500">Lexorank O(1) · DAG Dependencies · Realtime Sync</p>
              </div>
            </div>
            <nav className="hidden md:flex items-center gap-1 text-xs font-medium">
              <Link href="/work" className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700">
                Projects
              </Link>
              <Link href="/plans" className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100">
                Plans
              </Link>
              <Link href="/spaces" className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100">
                Spaces
              </Link>
            </nav>
          </div>

          {user && (
            <div className="flex items-center gap-3">
              <div className="text-right hidden sm:block">
                <p className="text-sm font-medium text-slate-800">{user.name}</p>
                <p className="text-xs text-slate-500 flex items-center justify-end gap-1">
                  <Shield className="w-3 h-3" />
                  {user.accountGroup} ({user.roles.join(", ")})
                </p>
              </div>
              <button
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Đăng xuất
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-6 py-8">
        <div className="mb-6">
          <h2 className="text-xl font-semibold text-slate-900">Dự án của bạn</h2>
          <p className="text-sm text-slate-500 mt-1">
            Chọn một dự án để mở Kanban Work Graph với kéo-thả thời gian thực và quản lý DAG.
          </p>
        </div>

        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse p-5"
              />
            ))}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {!loading && !error && projects.length === 0 && (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-500">
            Tài khoản hiện tại chưa được gắn vào dự án nào trong workspace.
          </div>
        )}

        {!loading && projects.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => (
              <Link
                key={p.id}
                href={`/work/${p.id}`}
                className="group bg-white border border-slate-200 hover:border-indigo-300 rounded-2xl p-5 shadow-sm hover:shadow transition flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className="w-3 h-3 rounded-full mt-1.5 shrink-0"
                      style={{ backgroundColor: p.color || "#0ea5e9" }}
                    />
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                      {p.member_role}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-3 group-hover:text-indigo-600 transition">
                    {p.name}
                  </h3>
                </div>
                <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <FolderKanban className="w-3.5 h-3.5" />
                    {p.task_count} tasks
                  </span>
                  <span className="text-indigo-600 font-medium">Mở bảng →</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
