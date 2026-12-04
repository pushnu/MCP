import { cp, readFile } from "node:fs/promises";
import { resolve } from "path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

function pdfResources(): Plugin {
  const source = resolve("node_modules/pdfjs-dist");
  const directories = ["cmaps", "standard_fonts", "wasm", "iccs"];

  return {
    name: "pdf-preview-resources",
    configureServer(server) {
      server.middlewares.use("/pdf-resources", (req, res, next) => {
        const match = req.url?.match(/^\/(cmaps|standard_fonts|wasm|iccs)\/([a-zA-Z0-9][\w.-]*)$/);
        if (!match) return next();
        void readFile(resolve(source, match[1], match[2])).then(
          (data) => {
            res.setHeader(
              "Content-Type",
              match[2].endsWith(".wasm") ? "application/wasm" : "application/octet-stream"
            );
            res.end(data);
          },
          () => next()
        );
      });
    },
    async writeBundle({ dir }) {
      if (!dir) return;
      const target = resolve(dir, "pdf-resources");
      await Promise.all(
        directories.map((name) =>
          cp(resolve(source, name), resolve(target, name), { recursive: true })
        )
      );
    }
  };
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    worker: { format: "es" },
    resolve: {
      alias: {
        "@renderer": resolve("src/renderer/src")
      }
    },
    plugins: [react(), pdfResources()]
  }
});
