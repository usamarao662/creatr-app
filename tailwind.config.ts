import type { Config } from "tailwindcss";

/**
 * Tailwind v4 + Next.js — content globs + theme bridge for `next/font` (Inter → --font-sans).
 */
const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
      },
      colors: {
        creatr: {
          deep: "var(--bg-deep)",
          mid: "var(--bg-mid)",
          elevated: "var(--bg-elevated)",
          border: "var(--border)",
          muted: "var(--text-muted)",
          accent: "var(--accent)",
          "accent-bright": "var(--accent-bright)",
        },
      },
      borderRadius: {
        "2.5xl": "1.125rem",
        "3.5xl": "1.375rem",
      },
      boxShadow: {
        "creatr-sidebar": "4px 0 32px -12px rgba(0, 0, 0, 0.55)",
        "creatr-glow": "0 0 80px -28px rgba(124, 106, 237, 0.28)",
        "creatr-inset": "inset 0 1px 0 rgba(255, 255, 255, 0.06)",
      },
    },
  },
};

export default config;
