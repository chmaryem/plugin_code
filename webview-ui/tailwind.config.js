/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
  ],
    theme: {
    extend: {
      colors: {
        caBg: "#0B1020",
        caSurface: "#111827",
        caSurface2: "#1F2740",
        caBorder: "#2B3454",
        caPrimary: "#7C3AED",
        caSuccess: "#10B981",
        caWarning: "#FBBF24",
        caDanger: "#F43F5E",
        caInfo: "#38BDF8",
      },
    },
  },
  plugins: [],
};