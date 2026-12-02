"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Folder,
  FileCode,
  Check,
  Copy,
  Download,
  Share2,
  Sparkles,
  Search,
  Type,
  Palette,
  Eye,
  SlidersHorizontal,
} from "lucide-react";

export const AssetGridMockup: React.FC = () => {
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  const copyToClipboard = (hex: string) => {
    setCopiedHex(hex);
    setTimeout(() => setCopiedHex(null), 1800);
  };

  const brandColors = [
    { name: "Deep Slate", hex: "#0F172A", bg: "bg-slate-900", text: "text-white" },
    { name: "Pastel Lavender", hex: "#8B5CF6", bg: "bg-purple-500", text: "text-white" },
    { name: "Fresh Mint", hex: "#10B981", bg: "bg-emerald-500", text: "text-white" },
    { name: "Soft Amber", hex: "#F59E0B", bg: "bg-amber-500", text: "text-white" },
  ];

  return (
    <div className="w-full rounded-2xl bg-white p-4 sm:p-6 border border-slate-200/90 shadow-sm">
      {/* Header & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
        <div className="flex items-center space-x-2">
          <div className="p-1.5 rounded-lg bg-purple-50 text-purple-700">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-800">
              Brand Asset Hub: 9space Design System
            </h4>
            <p className="text-[11px] text-slate-400">
              Cập nhật đồng bộ trực tiếp tới toàn bộ thành viên dự án
            </p>
          </div>
        </div>

        {/* Filter pills */}
        <div className="flex items-center space-x-1.5 overflow-x-auto text-[11px]">
          <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white font-medium cursor-pointer">
            Tất cả (24)
          </span>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 font-medium cursor-pointer transition">
            Logos
          </span>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 font-medium cursor-pointer transition">
            Bảng màu
          </span>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 font-medium cursor-pointer transition">
            Typography
          </span>
        </div>
      </div>

      {/* Asset Grid Layout */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {/* Card 1: Vector Logo Asset */}
        <div className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 hover:bg-white hover:border-slate-300 hover:shadow-sm transition group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-purple-600 bg-purple-50 px-2 py-0.5 rounded">
              Vector Master
            </span>
            <div className="flex space-x-1 opacity-0 group-hover:opacity-100 transition">
              <button
                type="button"
                className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100"
                title="Tải SVG"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Checkerboard preview canvas */}
          <div
            className="w-full h-24 rounded-lg border border-slate-200/80 flex items-center justify-center relative overflow-hidden"
            style={{
              backgroundImage:
                "linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)",
              backgroundSize: "16px 16px",
              backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
            }}
          >
            <div className="flex items-center space-x-2 bg-white/90 px-3 py-1.5 rounded-md shadow-xs border border-slate-200">
              <span className="w-5 h-5 rounded bg-slate-900 text-white flex items-center justify-center font-bold text-[11px]">
                9S
              </span>
              <span className="font-bold text-slate-900 tracking-tight text-xs">
                9space.lab
              </span>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-700 truncate max-w-[140px]">
              9space_Logo_Dark.svg
            </span>
            <span className="text-slate-400 font-mono text-[10px]">SVG • 42 KB</span>
          </div>
        </div>

        {/* Card 2: Brand Color Palette */}
        <div className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 hover:bg-white hover:border-slate-300 hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded">
              Bảng màu chuẩn
            </span>
            <Palette className="w-3.5 h-3.5 text-slate-400" />
          </div>

          <div className="grid grid-cols-4 gap-1.5 h-24">
            {brandColors.map((color, idx) => (
              <div
                key={idx}
                onClick={() => copyToClipboard(color.hex)}
                className={`rounded-lg ${color.bg} p-1.5 flex flex-col justify-between cursor-pointer transition transform hover:scale-105 relative group`}
              >
                <span className={`text-[8px] font-semibold ${color.text} opacity-80 truncate`}>
                  {color.name}
                </span>
                <div className="flex items-center justify-between text-[8px] font-mono font-medium text-white/90 bg-black/20 rounded px-1 py-0.5">
                  <span>{copiedHex === color.hex ? "ĐÃ SAO CHÉP" : color.hex}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
            <span>Bảng mã màu 4 tông chính</span>
            <span className="text-[10px] text-purple-600 font-medium">Click để sao chép HEX</span>
          </div>
        </div>

        {/* Card 3: Typography Specimen */}
        <div className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 hover:bg-white hover:border-slate-300 hover:shadow-sm transition group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
              Typography Specimen
            </span>
            <Type className="w-3.5 h-3.5 text-slate-400" />
          </div>

          <div className="w-full h-24 rounded-lg bg-white border border-slate-200 p-2.5 flex flex-col justify-between">
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 leading-none">
                Aa Bb Gg 123
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Inter Display • Regular / Medium / SemiBold
              </p>
            </div>
            <div className="text-[9px] text-slate-400 font-mono">
              LEADING: 140% • TRACKING: -0.02EM
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-700">Inter Sans Variable</span>
            <span className="text-slate-400 font-mono text-[10px]">WOFF2 & TTF</span>
          </div>
        </div>

        {/* Card 4: Template Directory */}
        <div className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 hover:bg-white hover:border-slate-300 hover:shadow-sm transition group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 bg-amber-50 px-2 py-0.5 rounded">
              Thư mục bàn giao
            </span>
            <Folder className="w-3.5 h-3.5 text-amber-500" />
          </div>

          <div className="w-full h-24 rounded-lg bg-white border border-slate-200 p-2.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] bg-slate-50 p-1.5 rounded">
                <span className="font-medium text-slate-700 truncate">
                  📁 Social_Ads_1080x1920_Templates
                </span>
                <span className="text-slate-400">12 files</span>
              </div>
              <div className="flex items-center justify-between text-[10px] bg-slate-50 p-1.5 rounded">
                <span className="font-medium text-slate-700 truncate">
                  📁 Packaging_Dielines_PrintReady
                </span>
                <span className="text-slate-400">6 files</span>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-700">Template Master Kit</span>
            <span className="text-emerald-600 font-medium text-[10px]">Đã đồng bộ</span>
          </div>
        </div>
      </div>
    </div>
  );
};
