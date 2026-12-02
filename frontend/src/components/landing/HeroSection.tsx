"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Sparkles,
  CheckCircle,
  Layers,
  MousePointer2,
  Check,
} from "lucide-react";

export const HeroSection: React.FC = () => {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (email) {
      setSubmitted(true);
      setTimeout(() => setSubmitted(false), 3000);
    }
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.15,
        delayChildren: 0.1,
      },
    },
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 18 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        type: "spring",
        stiffness: 90,
        damping: 15,
      },
    },
  };

  return (
    <section className="relative pt-32 pb-20 md:pt-40 md:pb-28 overflow-hidden bg-white">
      {/* Background soft ambient gradient glows */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[350px] bg-gradient-to-tr from-purple-100/50 via-sky-50/40 to-emerald-50/50 blur-3xl -z-10 pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          {/* CỘT TRÁI (Hero Content) */}
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="visible"
            className="lg:col-span-6 flex flex-col items-start text-left"
          >
            {/* Pill Badge */}
            <motion.div
              variants={itemVariants}
              className="inline-flex items-center space-x-2 px-3.5 py-1.5 rounded-full bg-purple-50 border border-purple-200/80 text-purple-700 text-xs font-semibold mb-6 shadow-xs"
            >
              <Sparkles className="w-3.5 h-3.5 text-purple-600" />
              <span>Nền tảng quản lý dự án cho Marketing & Design</span>
            </motion.div>

            {/* H1 Headline */}
            <motion.h1
              variants={itemVariants}
              className="text-4xl sm:text-5xl lg:text-[3.25rem] font-extrabold text-slate-900 tracking-tight leading-[1.12] mb-6"
            >
              Quản trị dự án thiết kế &amp; marketing{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-600 via-indigo-600 to-slate-900">
                không ma sát.
              </span>
            </motion.h1>

            {/* Subtitle */}
            <motion.p
              variants={itemVariants}
              className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-xl mb-8 font-normal"
            >
              Kết nối ý tưởng sáng tạo với khả năng thực thi. 9space giúp các
              creative agency và in-house team làm việc trôi chảy, tối ưu hóa
              flow state và phê duyệt asset thần tốc.
            </motion.p>

            {/* Email Form + CTA Button */}
            <motion.form
              variants={itemVariants}
              onSubmit={handleSubmit}
              className="w-full max-w-md flex flex-col sm:flex-row items-center gap-2 sm:gap-0 p-1.5 rounded-2xl sm:rounded-full bg-white border border-slate-300/80 shadow-md focus-within:border-purple-500 focus-within:ring-2 focus-within:ring-purple-200 transition mb-4"
            >
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Nhập email công việc của bạn..."
                required
                className="w-full px-4 py-3 text-sm text-slate-800 placeholder-slate-400 bg-transparent rounded-full focus:outline-none"
              />
              <button
                type="submit"
                className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-full text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 active:scale-95 transition shadow-xs whitespace-nowrap"
              >
                {submitted ? (
                  <>
                    <Check className="w-4 h-4 mr-1.5" />
                    <span>Đã ghi nhận!</span>
                  </>
                ) : (
                  <>
                    <span>Bắt đầu miễn phí</span>
                    <ArrowRight className="w-4 h-4 ml-1.5" />
                  </>
                )}
              </button>
            </motion.form>

            {/* Social Trust Micro-copy */}
            <motion.div
              variants={itemVariants}
              className="flex items-center space-x-4 text-xs text-slate-500 font-medium"
            >
              <span className="flex items-center">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-500 mr-1.5" />
                Dùng thử 14 ngày miễn phí
              </span>
              <span className="flex items-center">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-500 mr-1.5" />
                Không yêu cầu thẻ tín dụng
              </span>
            </motion.div>
          </motion.div>

          {/* CỘT PHẢI (Abstract Interactive Vector Mockup) */}
          <motion.div
            initial={{ opacity: 0, x: 25 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.7, delay: 0.2, type: "spring" }}
            className="lg:col-span-6 relative"
          >
            {/* Main Interactive Canvas Card */}
            <div className="relative rounded-3xl bg-slate-50/80 border border-slate-200/90 shadow-xl p-4 sm:p-6 backdrop-blur-md">
              {/* Window Header */}
              <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200/70">
                <div className="flex items-center space-x-2">
                  <span className="w-3 h-3 rounded-full bg-rose-400" />
                  <span className="w-3 h-3 rounded-full bg-amber-400" />
                  <span className="w-3 h-3 rounded-full bg-emerald-400" />
                  <span className="text-xs font-semibold text-slate-700 ml-2">
                    9space Board • Summer Campaign 2026
                  </span>
                </div>
                <div className="flex items-center space-x-2 text-[11px] font-medium text-purple-700 bg-purple-50 px-2.5 py-1 rounded-full border border-purple-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-600 animate-pulse" />
                  <span>3 Designer đang online</span>
                </div>
              </div>

              {/* Stacked Interactive Elements with Staggered Delays */}
              <div className="space-y-3">
                {/* Mockup Element 1: Active Task Banner */}
                <motion.div
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4 }}
                  className="rounded-xl bg-white p-3.5 border border-slate-200 shadow-sm flex items-center justify-between"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-9 h-9 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-xs">
                      KV
                    </div>
                    <div>
                      <div className="flex items-center space-x-2">
                        <h4 className="text-xs font-bold text-slate-800">
                          Bộ nhận diện Key Visual Hè 2026
                        </h4>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Đang review
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Phân công: Thùy Linh (Art Lead) • Hạn: 18:00 hôm nay
                      </p>
                    </div>
                  </div>
                  <div className="w-7 h-7 rounded-full bg-purple-600 text-white flex items-center justify-center text-xs font-bold shadow-xs">
                    TL
                  </div>
                </motion.div>

                {/* Mockup Element 2: Mini Kanban Stage Columns */}
                <div className="grid grid-cols-2 gap-3">
                  <motion.div
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.55 }}
                    className="rounded-xl bg-white p-3 border border-slate-200 shadow-sm"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        Giai đoạn Thiết kế
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700">
                        3
                      </span>
                    </div>
                    <div className="space-y-2">
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px]">
                        <span className="font-semibold text-slate-800 block">
                          3D Mockup Lon nước ép
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Render 85% • Blender
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px]">
                        <span className="font-semibold text-slate-800 block">
                          Story Motion 15s
                        </span>
                        <span className="text-[10px] text-slate-400">
                          After Effects
                        </span>
                      </div>
                    </div>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.7 }}
                    className="rounded-xl bg-white p-3 border border-slate-200 shadow-sm relative"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        Chờ Phê Duyệt
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                        1
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-200 text-[11px]">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-emerald-950">
                          Logo Typography Spec
                        </span>
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      </div>
                      <p className="text-[10px] text-emerald-800">
                        Đã có 4 phản hồi từ Client • Sẵn sàng ký duyệt
                      </p>
                    </div>

                    {/* Cursor Graphic pointing to the button */}
                    <div className="absolute -bottom-2 -right-1 flex items-center space-x-1 bg-slate-900 text-white text-[10px] font-medium px-2 py-0.5 rounded-full shadow-md">
                      <MousePointer2 className="w-3 h-3 fill-white text-white" />
                      <span>Huy (CD) đang duyệt</span>
                    </div>
                  </motion.div>
                </div>

                {/* Mockup Element 3: Bottom Stat Bar */}
                <motion.div
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.85 }}
                  className="rounded-xl bg-gradient-to-r from-purple-500/10 via-sky-500/10 to-emerald-500/10 p-3 border border-slate-200/80 flex items-center justify-between text-xs"
                >
                  <div className="flex items-center space-x-2">
                    <span className="font-semibold text-slate-800">
                      Hiệu suất tuần:
                    </span>
                    <span className="text-emerald-600 font-bold">
                      +38% thời gian phê duyệt
                    </span>
                  </div>
                  <span className="text-slate-500 font-medium text-[11px]">
                    0 task trôi deadline
                  </span>
                </motion.div>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
};
