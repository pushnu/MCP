import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// 화면(renderer)만 Vite로 묶는다. Electron Main·preload는 tsc로 따로 만든다(tsconfig.electron.json).
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "../../dist-renderer", emptyOutDir: true },
  test: {
    root: ".",
    include: ["electron/**/*.test.ts", "src/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["src/renderer/test/setup.ts"],
  },
});
