import { resolve } from "node:path";
import { defineConfig } from "vite";

const ROOT = resolve(import.meta.dirname, "..");

export default defineConfig({
  root: resolve(ROOT, "examples"),
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
  resolve: {
    alias: {
      "@honua/sdk/geometry": resolve(ROOT, "packages/sdk/src/geometry/index.ts"),
      "@honua/sdk/offline": resolve(ROOT, "packages/sdk/src/offline/index.ts"),
      "@honua/sdk/admin": resolve(ROOT, "packages/sdk/src/admin/index.ts"),
      "@honua/sdk/geocoding": resolve(ROOT, "packages/sdk/src/geocoding/index.ts"),
      "@honua/sdk/map-snapshot": resolve(ROOT, "packages/sdk/src/map-snapshot/index.ts"),
      "@honua/sdk/routing": resolve(ROOT, "packages/sdk/src/routing/index.ts"),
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
