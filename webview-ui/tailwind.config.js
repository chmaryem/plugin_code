/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
  ],
    theme: {
    extend: {
      colors: {
        // CSS variable-based tokens — support dark / light / system themes
        // Format: "rgb(var(--ca-xxx) / <alpha-value>)" enables bg-caPrimary/10 etc.
        caBg:      "rgb(var(--ca-bg)      / <alpha-value>)",
        caSurface: "rgb(var(--ca-surface) / <alpha-value>)",
        caSurface2:"rgb(var(--ca-surface2)/ <alpha-value>)",
        caBorder:  "rgb(var(--ca-border)  / <alpha-value>)",
        caPrimary: "rgb(var(--ca-primary) / <alpha-value>)",
        caSuccess: "rgb(var(--ca-success) / <alpha-value>)",
        caWarning: "rgb(var(--ca-warning) / <alpha-value>)",
        caDanger:  "rgb(var(--ca-danger)  / <alpha-value>)",
        caInfo:    "rgb(var(--ca-info)    / <alpha-value>)",
      },
    },
  },
  plugins: [],
};