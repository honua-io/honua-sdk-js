import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const ROOT = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      "@honua/sdk/geometry": resolve(ROOT, "packages/sdk/src/geometry/index.ts"),
      "@honua/sdk/offline": resolve(ROOT, "packages/sdk/src/offline/index.ts"),
      "@honua/sdk/admin": resolve(ROOT, "packages/sdk/src/admin/index.ts"),
      "@honua/sdk/geocoding": resolve(ROOT, "packages/sdk/src/geocoding/index.ts"),
      "@honua/sdk/routing": resolve(ROOT, "packages/sdk/src/routing/index.ts"),
      "@honua/sdk/node": resolve(ROOT, "packages/sdk/src/node/index.ts"),
      "@honua/sdk": resolve(ROOT, "packages/sdk/src/index.ts"),
      "@honua/ui/react": resolve(ROOT, "packages/ui/src/react/index.ts"),
      "@honua/ui": resolve(ROOT, "packages/ui/src/index.ts"),
      "@honua/migrate": resolve(ROOT, "packages/migrate/src/index.ts"),
      "@honua/mcp/safety": resolve(ROOT, "packages/mcp/src/safety.ts"),
      "@honua/mcp/tools": resolve(ROOT, "packages/mcp/src/tools.ts"),
      "@honua/mcp": resolve(ROOT, "packages/mcp/src/index.ts"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.{ts,tsx}"],
    environment: "node",
    testTimeout: 15_000,
  },
});
