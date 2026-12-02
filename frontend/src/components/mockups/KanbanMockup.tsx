"use client";

import React from "react";
import { motion } from "framer-motion";
import {
  Sparkles,
  Clock,
  MessageSquare,
  Paperclip,
  CheckCircle2,
  MoreHorizontal,
  Plus,
  ArrowRight,
} from "lucide-react";

interface CardProps {
  title: string;
  tag: string;
  tagColor: string;
  assignee: string;
  avatarBg: string;
  time: string;
  comments: number;
  files: number;
  progress?: number;
  isCompleted?: boolean;
}

const columns: Array<{
  id: string;
  title: string;
  count: number;
  badgeBg: string;
  cards: CardProps[];
}> = [
  {
    id: "ideas",
    title: "Phác thảo / Brief",
    count: 3,
    badgeBg: "bg-slate-100 text-slate-700",
    cards: [
      {
        title: "Moodboard nhận diện mùa Hè 2026",
        tag: "Branding",
        tagColor: "bg-purple-100 text-purple-700 border-purple-200",
        assignee: "NL",
        avatarBg: "bg-purple-500",
        time: "Hôm nay",
        comments: 4,
        files: 6,
        progress: 35,
      },
      {
        title: "3D Render lon nước ép thảo mộc",
        tag: "3D Design",
        tagColor: "bg-amber-100 text-amber-700 border-amber-200",
        assignee: "TH",
        avatarBg: "bg-amber-500",
        time: "Ngày mai",
        comments: 2,
        files: 3,
      },
    ],
  },
  {
    id: "in_progress",
    title: "Đang sản xuất",
    count: 2,
    badgeBg: "bg-blue-100 text-blue-700",
    cards: [
      {
        title: "Bộ banner đa kênh Mega Sale",
        tag: "Social Campaign",
        tagColor: "bg-emerald-100 text-emerald-700 border-emerald-200",
        assignee: "QT",
        avatarBg: "bg-emerald-500",
        time: "2 ngày nữa",
        comments: 8,
        files: 12,
        progress: 70,
      },
    ],
  },
  {
    id: "review",
    title: "Duyệt & Xuất bản",
    count: 4,
    badgeBg: "bg-emerald-100 text-emerald-700",
    cards: [
      {
        title: "Design System Guidelines v2.4",
        tag: "Core Asset",
        tagColor: "bg-indigo-100 text-indigo-700 border-indigo-200",
        assignee: "HB",
        avatarBg: "bg-indigo-600",
        time: "Hoàn tất",
        comments: 14,
        files: 5,
        progress: 100,
        isCompleted: true,
      },
    ],
  },
];

export const KanbanMockup: React.FC = () => {
  return (
    <div className="w-full rounded-2xl bg-slate-50/70 p-3 sm:p-5 border border-slate-200/80 shadow-sm backdrop-blur-sm">
      {/* Top Bar Mockup */}
      <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200/70">
        <div className="flex items-center space-x-2">
          <div className="w-2.5 h-2.5 rounded-full bg-rose-400/80" />
          <div className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
          <span className="text-xs font-medium text-slate-500 ml-2">
            Không gian làm việc: Campaign Hè 2026
          </span>
        </div>
        <div className="flex items-center space-x-2">
          <span className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200/60">
            <Sparkles className="w-3 h-3 mr-1" />
            Đồng bộ thời gian thực
          </span>
        </div>
      </div>

      {/* Columns Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {columns.map((col, colIdx) => (
          <div
            key={col.id}
            className="flex flex-col rounded-xl bg-white/90 p-3 border border-slate-200/60 shadow-sm min-h-[290px]"
          >
            {/* Column Header */}
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
              <div className="flex items-center space-x-2">
                <span className="text-xs font-semibold text-slate-800">
                  {col.title}
                </span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${col.badgeBg}`}
                >
                  {col.count}
                </span>
              </div>
              <button
                type="button"
                className="text-slate-400 hover:text-slate-600 transition"
                aria-label="Thêm thẻ"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Cards List */}
            <div className="space-y-2.5 flex-1">
              {col.cards.map((card, cIdx) => (
                <motion.div
                  key={cIdx}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 * (colIdx + cIdx), duration: 0.3 }}
                  whileHover={{ y: -2, transition: { duration: 0.15 } }}
                  className="rounded-lg bg-white p-3 border border-slate-200 shadow-[0_2px_4px_rgba(0,0,0,0.02)] hover:border-slate-300 hover:shadow-md transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${card.tagColor}`}
                    >
                      {card.tag}
                    </span>
                    <MoreHorizontal className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition" />
                  </div>

                  <h4 className="text-xs font-semibold text-slate-800 line-clamp-2 mb-2 group-hover:text-purple-700 transition">
                    {card.title}
                  </h4>

                  {card.progress !== undefined && (
                    <div className="mb-2.5">
                      <div className="flex justify-between items-center text-[10px] text-slate-500 mb-1">
                        <span>Tiến độ</span>
                        <span className="font-medium text-slate-700">
                          {card.progress}%
                        </span>
                      </div>
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            card.isCompleted ? "bg-emerald-500" : "bg-purple-500"
                          }`}
                          style={{ width: `${card.progress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                    <div className="flex items-center space-x-2">
                      <span className="inline-flex items-center text-slate-400">
                        <MessageSquare className="w-3 h-3 mr-0.5" />
                        {card.comments}
                      </span>
                      <span className="inline-flex items-center text-slate-400">
                        <Paperclip className="w-3 h-3 mr-0.5" />
                        {card.files}
                      </span>
                    </div>

                    <div className="flex items-center space-x-1.5">
                      {card.isCompleted ? (
                        <span className="inline-flex items-center text-[10px] font-medium text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">
                          <CheckCircle2 className="w-3 h-3 mr-0.5" />
                          Đã duyệt
                        </span>
                      ) : (
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold text-white shadow-xs ${card.avatarBg}`}
                        >
                          {card.assignee}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}

              {col.id === "in_progress" && (
                <div className="rounded-lg border border-dashed border-slate-300 p-2.5 text-center text-[11px] text-slate-400 flex items-center justify-center space-x-1 hover:border-slate-400 hover:text-slate-600 transition cursor-pointer">
                  <span>Kéo thả thẻ vào đây</span>
                  <ArrowRight className="w-3 h-3" />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
