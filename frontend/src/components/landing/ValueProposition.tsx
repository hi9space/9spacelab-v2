"use client";

import React from "react";
import { motion } from "framer-motion";
import { valueCards } from "@/data/landingData";
import { Feather, Layers, Zap, Sparkles } from "lucide-react";

export const ValueProposition: React.FC = () => {
  const getIcon = (name: string) => {
    switch (name) {
      case "Feather":
        return <Feather className="w-5 h-5 text-purple-600" />;
      case "Layers":
        return <Layers className="w-5 h-5 text-emerald-600" />;
      case "Zap":
        return <Zap className="w-5 h-5 text-amber-600" />;
      default:
        return <Sparkles className="w-5 h-5 text-purple-600" />;
    }
  };

  const getBadgeStyle = (idx: number) => {
    switch (idx) {
      case 0:
        return "bg-purple-50 text-purple-700 border-purple-200";
      case 1:
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case 2:
        return "bg-amber-50 text-amber-700 border-amber-200";
      default:
        return "bg-slate-100 text-slate-700 border-slate-200";
    }
  };

  return (
    <section
      id="philosophy"
      className="py-24 lg:py-32 bg-gradient-to-b from-slate-50 via-purple-50/20 to-white relative overflow-hidden"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Centered Heading */}
        <div className="max-w-3xl mx-auto text-center mb-16 lg:mb-20">
          <span className="inline-flex items-center text-xs font-semibold px-3 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200/80 mb-4">
            Triết lý vận hành 9space
          </span>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-6">
            Tinh gọn &amp; Thuận tự nhiên —{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-600 to-indigo-600">
              Giải phóng năng lượng cho sáng tạo.
            </span>
          </h2>

          <p className="text-base sm:text-lg text-slate-600 leading-relaxed font-normal">
            Lấy cảm hứng từ sự lưu chuyển không ngừng của dòng nước trong triết học
            phương Đông, 9space loại bỏ triệt để các bước thừa thãi, tiếng ồn thông
            báo và rào cản trao đổi. Để mỗi thành viên trong đội ngũ luôn ở trạng
            thái sáng suốt và thăng hoa nhất.
          </p>
        </div>

        {/* 3 Minimalist Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {valueCards.map((card, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ delay: 0.15 * idx, duration: 0.5, type: "spring" }}
              whileHover={{ y: -4, transition: { duration: 0.2 } }}
              className="rounded-2xl bg-white p-7 sm:p-8 border border-slate-200/90 shadow-sm hover:shadow-md hover:border-slate-300 transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-6">
                  <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center">
                    {getIcon(card.icon)}
                  </div>
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${getBadgeStyle(
                      idx
                    )}`}
                  >
                    {card.tag}
                  </span>
                </div>

                <h3 className="text-lg font-bold text-slate-900 tracking-tight mb-2">
                  {card.title}
                </h3>

                <p className="text-xs font-semibold text-purple-700 mb-3">
                  {card.subtitle}
                </p>

                <p className="text-sm text-slate-600 leading-relaxed font-normal">
                  {card.description}
                </p>
              </div>

              <div className="pt-6 mt-6 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-slate-400">
                <span>0{idx + 1}/3 Trụ cột</span>
                <span className="text-slate-700">9space Flow Engine</span>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
};
