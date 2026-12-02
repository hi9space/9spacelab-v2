"use client";

import React from "react";
import { motion } from "framer-motion";
import { featuresData, FeatureItem } from "@/data/landingData";
import { KanbanMockup } from "@/components/mockups/KanbanMockup";
import { ProofingMockup } from "@/components/mockups/ProofingMockup";
import { AssetGridMockup } from "@/components/mockups/AssetGridMockup";
import { Check, Sparkles, ArrowRight } from "lucide-react";

export const FeatureSection: React.FC = () => {
  const renderMockup = (type: FeatureItem["mockupType"]) => {
    switch (type) {
      case "kanban":
        return <KanbanMockup />;
      case "proofing":
        return <ProofingMockup />;
      case "dam":
        return <AssetGridMockup />;
      default:
        return null;
    }
  };

  return (
    <div id="features" className="divide-y divide-slate-100">
      {featuresData.map((feature, idx) => {
        const isEven = idx % 2 === 1; // Section xen kẽ màu nền & đảo vị trí

        return (
          <section
            key={feature.id}
            id={feature.id}
            className={`py-20 lg:py-28 ${isEven ? "bg-slate-50/80" : "bg-white"}`}
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div
                className={`grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center ${
                  feature.reverse
                    ? "lg:flex-row-reverse" // Desktop: Đảo vị trí
                    : ""
                }`}
              >
                {/* KHỐI TEXT (Luôn hiển thị trước trên mobile nhờ thứ tự DOM hoặc flex-col-reverse) */}
                <motion.div
                  initial={{ opacity: 0, y: 25 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-80px" }}
                  transition={{ duration: 0.6, type: "spring", stiffness: 90 }}
                  className={`lg:col-span-5 ${
                    feature.reverse ? "lg:order-2" : "lg:order-1"
                  }`}
                >
                  {/* Badge */}
                  <span className="inline-flex items-center text-xs font-semibold px-3 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200/80 mb-4">
                    <Sparkles className="w-3 h-3 mr-1.5" />
                    {feature.badge}
                  </span>

                  {/* Feature Title */}
                  <h3 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight mb-4">
                    {feature.title}
                  </h3>

                  {/* Subtitle */}
                  <p className="text-base sm:text-lg font-medium text-slate-700 leading-snug mb-4">
                    {feature.subtitle}
                  </p>

                  {/* Description */}
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-6 font-normal">
                    {feature.description}
                  </p>

                  {/* Highlights Bullet List */}
                  <ul className="space-y-3 mb-8">
                    {feature.highlights.map((item, hIdx) => (
                      <li key={hIdx} className="flex items-start space-x-3">
                        <div className="w-5 h-5 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5 border border-emerald-200">
                          <Check className="w-3 h-3 stroke-[2.5]" />
                        </div>
                        <span className="text-xs sm:text-sm text-slate-700 font-medium">
                          {item}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {/* Action Link */}
                  <a
                    href="#get-started"
                    className="inline-flex items-center text-sm font-semibold text-purple-700 hover:text-purple-800 transition group"
                  >
                    <span>Khám phá tính năng chi tiết</span>
                    <ArrowRight className="w-4 h-4 ml-1.5 transform group-hover:translate-x-1 transition" />
                  </a>
                </motion.div>

                {/* KHỐI MOCKUP */}
                <motion.div
                  initial={{ opacity: 0, y: 30 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-80px" }}
                  transition={{
                    duration: 0.7,
                    delay: 0.15,
                    type: "spring",
                    stiffness: 85,
                  }}
                  className={`lg:col-span-7 ${
                    feature.reverse ? "lg:order-1" : "lg:order-2"
                  }`}
                >
                  {renderMockup(feature.mockupType)}
                </motion.div>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
};
