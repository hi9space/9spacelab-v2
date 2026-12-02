import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://9space.xyz"),
  title: {
    template: "%s | 9space",
    default: "9space — Quản Trị Dự Án Thiết Kế & Marketing Không Ma Sát",
  },
  description:
    "Nền tảng quản trị dự án & tối ưu quy trình chuyên biệt cho Creative Agency và Marketing Team.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi" className={`scroll-smooth ${inter.variable}`}>
      <body className="font-sans antialiased text-slate-900 bg-white">
        {children}
      </body>
    </html>
  );
}
