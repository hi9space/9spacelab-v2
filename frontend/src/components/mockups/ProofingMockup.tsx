"use client";

import React from "react";
import { motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Clock,
  CornerDownRight,
  Eye,
  Layers,
  MessageCircle,
  Pin,
  Send,
  Sliders,
  ZoomIn,
} from "lucide-react";

export const ProofingMockup: React.FC = () => {
  return (
    <div className="w-full rounded-2xl bg-white p-4 sm:p-6 border border-slate-200/90 shadow-sm relative overflow-hidden">
      {/* Proofing Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
          </div>
          <span className="text-xs font-semibold text-slate-800">
            KeyVisual_SummerFest_v2.4.fig
          </span>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
            Phiên bản 2.4 (Mới nhất)
          </span>
        </div>

        <div className="flex items-center space-x-2 text-xs">
          <button
            type="button"
            className="flex items-center space-x-1 px-2.5 py-1 rounded-md text-slate-600 bg-slate-100 hover:bg-slate-200 transition"
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="text-[11px] font-medium">So sánh với v2.3</span>
          </button>
          <button
            type="button"
            className="flex items-center space-x-1 px-3 py-1 rounded-md text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition font-medium text-[11px]"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Phê duyệt bản này</span>
          </button>
        </div>
      </div>

      {/* Main Proofing Canvas with Pin Annotations */}
      <div className="relative rounded-xl border border-slate-200 bg-slate-50/60 p-4 min-h-[340px] flex items-center justify-center overflow-hidden">
        {/* Subtle grid pattern background */}
        <div
          className="absolute inset-0 opacity-[0.4]"
          style={{
            backgroundImage:
              "radial-gradient(#94a3b8 0.75px, transparent 0.75px)",
            backgroundSize: "16px 16px",
          }}
        />

        {/* Abstract Flat Vector Artwork (No external image) */}
        <div className="relative w-full max-w-[420px] aspect-[4/3] rounded-xl bg-white border border-slate-200/90 shadow-sm p-5 flex flex-col justify-between overflow-hidden">
          {/* Flat vector abstract graphic shapes */}
          <div className="absolute -top-10 -right-10 w-44 h-44 rounded-full bg-purple-100/70 blur-2xl" />
          <div className="absolute -bottom-8 -left-8 w-44 h-44 rounded-full bg-emerald-100/70 blur-2xl" />

          {/* Top of the artwork */}
          <div className="relative z-10">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-lg bg-slate-900 flex items-center justify-center text-white text-[10px] font-bold">
                  9S
                </div>
                <div className="h-2 w-16 bg-slate-200 rounded-full" />
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                DIMENSION: 1080x1350
              </div>
            </div>

            <div className="space-y-2 mt-4">
              <div className="h-6 w-3/4 rounded-md bg-gradient-to-r from-slate-900 via-slate-800 to-slate-700" />
              <div className="h-3 w-1/2 rounded bg-slate-200" />
            </div>
          </div>

          {/* Center Graphic composition */}
          <div className="relative z-10 flex items-center justify-center my-2">
            <div className="w-28 h-28 rounded-2xl bg-gradient-to-tr from-purple-500/10 to-indigo-500/20 border border-purple-200/60 flex items-center justify-center relative">
              <div className="w-16 h-16 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-600 shadow-md flex items-center justify-center text-white font-bold text-lg">
                ✦
              </div>
              <div className="absolute -bottom-2 -right-2 px-2 py-0.5 rounded bg-emerald-500 text-white text-[9px] font-medium">
                4K VECTOR
              </div>
            </div>
          </div>

          {/* Bottom elements of the artwork */}
          <div className="relative z-10 flex items-center justify-between pt-3 border-t border-slate-100 text-[10px] text-slate-400">
            <div className="flex space-x-1.5">
              <span className="w-3 h-3 rounded-full bg-purple-500" />
              <span className="w-3 h-3 rounded-full bg-indigo-500" />
              <span className="w-3 h-3 rounded-full bg-emerald-400" />
            </div>
            <span>APPROVED GUIDELINE</span>
          </div>

          {/* Pinpoint Annotation 1 (Top Right) */}
          <div className="absolute top-8 right-12 z-20">
            <span className="relative flex h-6 w-6">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-6 w-6 bg-purple-600 text-white text-[11px] font-bold items-center justify-center shadow-md cursor-pointer">
                1
              </span>
            </span>
          </div>

          {/* Pinpoint Annotation 2 (Center Badge) */}
          <div className="absolute bottom-16 left-14 z-20">
            <span className="relative flex h-6 w-6">
              <span className="relative inline-flex rounded-full h-6 w-6 bg-emerald-600 text-white text-[11px] font-bold items-center justify-center shadow-md cursor-pointer">
                2
              </span>
            </span>
          </div>
        </div>

        {/* Floating Interactive Comment Card (Mocking Real Proofing Thread) */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.35 }}
          className="absolute right-3 sm:right-6 bottom-4 sm:bottom-6 w-64 sm:w-72 bg-white/95 rounded-xl border border-slate-200 shadow-lg p-3.5 backdrop-blur-md z-30"
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <span className="w-4 h-4 rounded-full bg-purple-600 text-white text-[9px] font-bold flex items-center justify-center">
                1
              </span>
              <span className="text-xs font-semibold text-slate-800">
                Ghi chú tọa độ #1
              </span>
            </div>
            <span className="text-[10px] text-emerald-600 font-medium flex items-center">
              <Check className="w-3 h-3 mr-0.5" />
              Đã xử lý
            </span>
          </div>

          {/* Thread messages */}
          <div className="space-y-2 text-xs">
            <div className="flex items-start space-x-2">
              <div className="w-5 h-5 rounded-full bg-purple-600 text-white text-[9px] font-semibold flex items-center justify-center shrink-0">
                CD
              </div>
              <div className="bg-slate-50 p-2 rounded-lg border border-slate-100 flex-1">
                <div className="flex justify-between items-center mb-0.5">
                  <span className="text-[10px] font-semibold text-slate-700">
                    Creative Director
                  </span>
                  <span className="text-[9px] text-slate-400">10:24 AM</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-snug">
                  Đổi gradient sang tông lavender nhạt để đồng bộ với guideline hè nhé.
                </p>
              </div>
            </div>

            <div className="flex items-start space-x-2 pl-3">
              <CornerDownRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
              <div className="bg-emerald-50/70 p-2 rounded-lg border border-emerald-100 flex-1">
                <div className="flex justify-between items-center mb-0.5">
                  <span className="text-[10px] font-semibold text-emerald-800">
                    Lead Designer
                  </span>
                  <span className="text-[9px] text-emerald-600">Đã cập nhật</span>
                </div>
                <p className="text-[11px] text-emerald-700">
                  Đã cập nhật ở bản v2.4, mời team duyệt!
                </p>
              </div>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Bottom Proofing Toolstrip */}
      <div className="flex items-center justify-between pt-3 mt-3 text-xs text-slate-500 border-t border-slate-100">
        <div className="flex items-center space-x-3 text-[11px]">
          <span className="inline-flex items-center">
            <Pin className="w-3 h-3 mr-1 text-purple-600" />
            2 điểm ghim phản hồi
          </span>
          <span className="inline-flex items-center text-slate-400">
            <Clock className="w-3 h-3 mr-1" />
            Cập nhật 15 phút trước
          </span>
        </div>
        <div className="text-[11px] text-slate-400">
          Chế độ xem: <span className="text-slate-700 font-medium">Pixel Perfect 100%</span>
        </div>
      </div>
    </div>
  );
};
