"use client";

import React from "react";
import { motion } from "framer-motion";
import { ArrowRight, Sparkles, MessageSquare, ShieldCheck, Zap } from "lucide-react";

export const FinalCTA: React.FC = () => {
  return (
    <section id="get-started" className="py-20 lg:py-28 bg-white relative overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, scale: 0.98, y: 20 }}
          whileInView={{ opacity: 1, scale: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.6, type: "spring" }}
          className="relative rounded-3xl bg-slate-900 text-white p-8 sm:p-14 lg:p-18 overflow-hidden text-center shadow-xl"
        >
          {/* Ambient vector glow background */}
          <div className="absolute -top-32 -left-32 w-80 h-80 rounded-full bg-purple-600/25 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-32 -right-32 w-80 h-80 rounded-full bg-emerald-500/20 blur-3xl pointer-events-none" />

          {/* Badge */}
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/10 text-purple-200 text-xs font-semibold mb-6 border border-white/15">
            <Sparkles className="w-3.5 h-3.5 text-purple-300" />
            <span>Khởi đầu kỷ nguyên sáng tạo không ma sát</span>
          </div>

          {/* Heading */}
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight max-w-3xl mx-auto mb-6">
            Sẵn sàng để làm việc{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-300 via-sky-200 to-emerald-200">
              trôi chảy hơn?
            </span>
          </h2>

          <p className="text-base sm:text-lg text-slate-300 max-w-2xl mx-auto leading-relaxed mb-10 font-normal">
            Gia nhập cùng hơn 300+ creative agency và marketing team đang vận hành
            dự án mượt mà với 9space. Thiết lập không gian làm việc chỉ trong 2 phút.
          </p>

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 max-w-md mx-auto mb-10">
            <a
              href="/register"
              className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-3.5 rounded-full text-sm font-bold text-slate-900 bg-white hover:bg-slate-100 transition shadow-lg hover:shadow-xl transform hover:-translate-y-0.5"
            >
              <span>Bắt đầu miễn phí</span>
              <ArrowRight className="w-4 h-4 ml-2" />
            </a>

            <a
              href="/contact"
              className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-3.5 rounded-full text-sm font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/20 transition backdrop-blur-xs"
            >
              <MessageSquare className="w-4 h-4 mr-2 text-slate-300" />
              <span>Liên hệ đội ngũ</span>
            </a>
          </div>

          {/* Trust badges footer */}
          <div className="flex flex-wrap items-center justify-center gap-6 text-xs text-slate-400 font-medium pt-8 border-t border-white/10">
            <span className="flex items-center">
              <Zap className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
              Triển khai ngay trong 120 giây
            </span>
            <span className="flex items-center">
              <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
              Bảo mật tiêu chuẩn doanh nghiệp
            </span>
            <span>Hỗ trợ onboarding 1-on-1 cho Creative Agency</span>
          </div>
        </motion.div>
      </div>
    </section>
  );
};
