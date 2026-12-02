"use client";

import React from "react";
import Link from "next/link";
import { footerColumns } from "@/data/landingData";
import { ArrowUpRight } from "lucide-react";

export const Footer: React.FC = () => {
  return (
    <footer className="bg-slate-50 border-t border-slate-200/80 pt-16 pb-12 text-slate-600 text-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-10 lg:gap-8 pb-12 border-b border-slate-200">
          {/* Brand Info */}
          <div className="lg:col-span-2 space-y-4">
            <Link href="/" className="flex items-center space-x-2 group">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-sm tracking-tight">
                9S
              </div>
              <span className="text-xl font-extrabold text-slate-900 tracking-tight">
                9space<span className="text-purple-600">.</span>
              </span>
            </Link>

            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-sm">
              Nền tảng quản lý dự án &amp; tối ưu hóa luồng công việc chuyên biệt
              cho các Creative Agency, Design Studios và In-house Marketing Teams.
            </p>

            <div className="pt-2 text-xs text-slate-400">
              <p>Email: hello@9space.xyz</p>
              <p>Văn phòng: Tầng 9, Creative Lab Hub, TP. Hồ Chí Minh</p>
            </div>
          </div>

          {/* Nav Columns from Data */}
          {footerColumns.map((col, idx) => (
            <div key={idx} className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                {col.title}
              </h4>
              <ul className="space-y-2.5">
                {col.links.map((link, lIdx) => (
                  <li key={lIdx}>
                    <a
                      href={link.href}
                      className="text-xs sm:text-sm text-slate-500 hover:text-slate-900 transition flex items-center group"
                    >
                      <span>{link.label}</span>
                      {link.href.startsWith("http") && (
                        <ArrowUpRight className="w-3 h-3 ml-1 text-slate-400 group-hover:text-slate-900 transition" />
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom Credits */}
        <div className="pt-8 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-4">
          <p>© 2026 9space.xyz — Vận hành không ma sát cho ngành sáng tạo.</p>
          <div className="flex items-center space-x-6">
            <a href="/privacy" className="hover:text-slate-900 transition">
              Bảo mật
            </a>
            <a href="/terms" className="hover:text-slate-900 transition">
              Điều khoản
            </a>
            <a href="/aboutus#services" className="text-purple-600 hover:text-purple-700 font-medium">
              Về Dịch vụ 9space
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
};
