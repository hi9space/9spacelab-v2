"use client";

import React from "react";
import { clientLogos } from "@/data/landingData";
import { Hexagon, Triangle, Circle, Square, Diamond } from "lucide-react";

export const SocialProof: React.FC = () => {
  const renderIcon = (name: string) => {
    switch (name) {
      case "Hexagon":
        return <Hexagon className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
      case "Triangle":
        return <Triangle className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
      case "Circle":
        return <Circle className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
      case "Square":
        return <Square className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
      case "Diamond":
        return <Diamond className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
      default:
        return <Circle className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition" />;
    }
  };

  return (
    <section className="py-12 bg-slate-50/70 border-y border-slate-200/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <p className="text-center text-xs font-semibold uppercase tracking-wider text-slate-500 mb-8">
          Được tin dùng bởi các creative agency và thương hiệu hàng đầu
        </p>

        {/* Brand logos flex container */}
        <div className="flex flex-wrap items-center justify-center gap-8 md:gap-14 lg:gap-20">
          {clientLogos.map((client, idx) => (
            <div
              key={idx}
              className="flex items-center space-x-2.5 grayscale opacity-70 hover:grayscale-0 hover:opacity-100 transition-all duration-300 group cursor-default"
            >
              <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-xs group-hover:border-purple-200 group-hover:shadow-sm transition">
                {renderIcon(client.icon)}
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-bold tracking-tight text-slate-800 group-hover:text-slate-900 transition">
                  {client.name}
                </span>
                <span className="text-[10px] text-slate-400 font-medium">
                  {client.domain}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
