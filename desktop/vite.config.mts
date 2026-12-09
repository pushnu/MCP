import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { normalizePath } from "vite";
import { defineConfig } from "vitest/config";

const pdfjsDir = normalizePath(`${import.meta.dirname}/node_modules/pdfjs-dist`);

// 화면(renderer)만 Vite로 묶는다. Electron Main·preload는 tsc로 따로 만든다(tsconfig.electron.json).
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [
    react(),
    // pdf.js가 글꼴이 들어 있지 않은 PDF를 그릴 때 읽는 파일. lib/pdf.ts의 ./pdfjs/ 경로와 맞춘다.
    viteStaticCopy({
      targets: [
        { src: `${pdfjsDir}/cmaps/*`, dest: "pdfjs/cmaps", rename: { stripBase: true } },
        { src: `${pdfjsDir}/standard_fonts/*`, dest: "pdfjs/standard_fonts", rename: { stripBase: true } },
      ],
    }),
  ],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "../../dist-renderer", emptyOutDir: true },
  test: {
    root: ".",
    include: ["electron/**/*.test.ts", "src/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["src/renderer/test/setup.ts"],
  },
});
