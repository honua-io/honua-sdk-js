import { resolve } from "node:path";
import { defineConfig } from "vite";

const ROOT = resolve(import.meta.dirname, "..");

export default defineConfig({
  root: resolve(ROOT, "demos"),
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
  resolve: {
    alias: {
      "@honua/sdk": resolve(ROOT, "packages/sdk/src/index.ts"),
      "@honua/ui/react": resolve(ROOT, "packages/ui/src/react/index.ts"),
      "@honua/ui": resolve(ROOT, "packages/ui/src/index.ts"),
    },
  },
  server: {
    port: 4173,
    strictPort: false,
  },
});
