import React from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/landing/Navbar";
import { HeroSection } from "@/components/landing/HeroSection";
import { SocialProof } from "@/components/landing/SocialProof";
import { FeatureSection } from "@/components/landing/FeatureSection";
import { ValueProposition } from "@/components/landing/ValueProposition";
import { FinalCTA } from "@/components/landing/FinalCTA";
import { Footer } from "@/components/landing/Footer";

export const metadata: Metadata = {
  title: "Dịch Vụ & Nền Tảng Quản Lý Dự Án Sáng Tạo | 9space",
  description:
    "9space — Nền tảng quản trị dự án & cộng tác thiết kế không ma sát dành riêng cho Marketing & Design teams. Lấy cảm hứng từ Asana nhưng tối ưu hóa tuyệt đối cho giới sáng tạo.",
  openGraph: {
    title: "9space — Nền tảng Quản Trị Dự Án Marketing & Design",
    description:
      "Vận hành không ma sát: Kanban trực quan, Proofing chấm điểm trên pixel, Quản lý Digital Asset tập trung.",
    url: "https://9space.xyz/aboutus#services",
    siteName: "9space",
    locale: "vi_VN",
    type: "website",
  },
};

export default function ServicesPage() {
  return (
    <div className="min-h-screen bg-white text-slate-900 selection:bg-purple-100 selection:text-purple-900 antialiased font-sans">
      {/* Sticky Navigation Bar */}
      <Navbar />

      <main>
        {/* Section Hero (Split layout 50/50 Asana style) */}
        <HeroSection />

        {/* Social Proof Banner */}
        <SocialProof />

        {/* Services & Core Features Section (#services anchor for direct link access) */}
        <div id="services" className="scroll-mt-24">
          <FeatureSection />
        </div>

        {/* Value Proposition / Vibe Section (Flow state, Eastern Philosophy) */}
        <ValueProposition />

        {/* Final Call to Action */}
        <FinalCTA />
      </main>

      {/* Footer */}
      <Footer />
    </div>
  );
}
