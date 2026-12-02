/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        pastel: {
          lavender: "#F3F0FA",
          "lavender-border": "#E2DAF2",
          "lavender-text": "#6B46C1",
          mint: "#EDF9F4",
          "mint-border": "#C7EEDF",
          "mint-text": "#0D9488",
          slate: "#F1F5F9",
          "slate-border": "#CBD5E1",
          "slate-text": "#475569",
          amber: "#FEF7EE",
          "amber-border": "#FCE3C5",
          "amber-text": "#D97706",
          rose: "#FFF1F2",
          "rose-border": "#FECDD3",
          "rose-text": "#E11D48",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
      },
      animation: {
        "float-slow": "float 6s ease-in-out infinite",
        "pulse-subtle": "pulseSubtle 3s ease-in-out infinite",
      },
      keyframes: {
        float: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-6px)" },
        },
        pulseSubtle: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.8" },
        },
      },
    },
  },
  plugins: [],
};
