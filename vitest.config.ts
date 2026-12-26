import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

const ROOT = import.meta.dirname;

/** The reporters of a suite that has to run in full before a merge. */
export const COMPLETE_RUN = ["default", resolve(ROOT, "scripts/lib/complete-run.mjs")];

export default defineConfig({
  resolve: {
    alias: {
      "@honua/sdk/query": resolve(ROOT, "packages/sdk/src/query/index.ts"),
      "@honua/sdk/geometry": resolve(ROOT, "packages/sdk/src/geometry/index.ts"),
      "@honua/sdk/spatial": resolve(ROOT, "packages/sdk/src/spatial/index.ts"),
      "@honua/sdk/cartography": resolve(ROOT, "packages/sdk/src/cartography/index.ts"),
      "@honua/sdk/offline": resolve(ROOT, "packages/sdk/src/offline/index.ts"),
      "@honua/sdk/admin": resolve(ROOT, "packages/sdk/src/admin/index.ts"),
      "@honua/sdk/geocoding": resolve(ROOT, "packages/sdk/src/geocoding/index.ts"),
      "@honua/sdk/map-snapshot": resolve(ROOT, "packages/sdk/src/map-snapshot/index.ts"),
      "@honua/sdk/routing": resolve(ROOT, "packages/sdk/src/routing/index.ts"),
      "@honua/sdk/deck": resolve(ROOT, "packages/sdk/src/deck/index.ts"),
      "@honua/sdk/analytics": resolve(ROOT, "packages/sdk/src/analytics/index.ts"),
      "@honua/sdk/agent-tools": resolve(ROOT, "packages/sdk/src/agent-tools/index.ts"),
      "@honua/sdk/i18n": resolve(ROOT, "packages/sdk/src/i18n/index.ts"),
      "@honua/sdk/auth": resolve(ROOT, "packages/sdk/src/auth/index.ts"),
      "@honua/sdk/cog": resolve(ROOT, "packages/sdk/src/cog/index.ts"),
      "@honua/sdk/nl": resolve(ROOT, "packages/sdk/src/nl/index.ts"),
      "@honua/sdk/zarr": resolve(ROOT, "packages/sdk/src/zarr/index.ts"),
      "@honua/sdk/coverages": resolve(ROOT, "packages/sdk/src/coverages/index.ts"),
      "@honua/sdk/odata": resolve(ROOT, "packages/sdk/src/odata/index.ts"),
      "@honua/sdk/grpc-web": resolve(ROOT, "packages/sdk/src/grpc-web/index.ts"),
      "@honua/sdk/cloud-native": resolve(ROOT, "packages/sdk/src/cloud-native/index.ts"),
      "@honua/sdk/node": resolve(ROOT, "packages/sdk/src/node/index.ts"),
      "@honua/sdk": resolve(ROOT, "packages/sdk/src/index.ts"),
      "@honua/ui/react": resolve(ROOT, "packages/ui/src/react/index.ts"),
      "@honua/ui/frameworks": resolve(ROOT, "packages/ui/src/frameworks/index.ts"),
      "@honua/ui": resolve(ROOT, "packages/ui/src/index.ts"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "packages/*/test/live/**"],
    environment: "node",
    // Bound concurrent jsdom instances on large CI hosts.
    maxWorkers: 4,
    setupFiles: ["./packages/ui/test/setup.ts", "./packages/sdk/test/support/readiness.ts"],
    testTimeout: 15_000,
  },
});
