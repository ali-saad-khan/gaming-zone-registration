import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { ink: "#0b0b14", panel: "#14142a", edge: "#2a2a4a" },
      boxShadow: { glow: "0 0 40px -8px rgba(139,92,246,0.6)" },
    },
  },
  plugins: [],
};
export default config;
