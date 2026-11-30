import path from "node:path";

import { defineConfig } from "vitest/config";

const ci = Boolean(process.env.CI);

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@honua/sdk-js/nl-map-control",
        replacement: path.resolve(import.meta.dirname, "src/nl-map-control/index.ts"),
      },
      // Subpath aliases come first so the prefix-matching parent
      // aliases below cannot rewrite `@honua/app-platform/operator/<sub>`
      // into `src/operator/index.ts/<sub>` (which is a nonexistent
      // path). Each must be an exact-suffix entry pointing at the
      // matching `index.ts` for that subpath export.
      {
        find: "@honua/sdk-js/interactions/declarative",
        replacement: path.resolve(import.meta.dirname, "src/interactions/declarative.ts"),
      },
      {
        find: "@honua/sdk-js/studio-agent",
        replacement: path.resolve(import.meta.dirname, "src/studio-agent/index.ts"),
      },
      {
        find: "@honua/app-platform/operator/controllers",
        replacement: path.resolve(import.meta.dirname, "src/operator/controllers/index.ts"),
      },
      {
        find: "@honua/app-platform/operator/workspace",
        replacement: path.resolve(import.meta.dirname, "src/operator/workspace/index.ts"),
      },
      {
        find: "@honua/app-platform/operator/theming",
        replacement: path.resolve(import.meta.dirname, "src/operator/theming/index.ts"),
      },
      {
        find: "@honua/app-platform/operator/i18n",
        replacement: path.resolve(import.meta.dirname, "src/operator/i18n/index.ts"),
      },
      {
        find: "@honua/app-platform/app-workspace",
        replacement: path.resolve(import.meta.dirname, "src/app-workspace/index.ts"),
      },
      {
        find: "@honua/app-platform/app-controller",
        replacement: path.resolve(import.meta.dirname, "src/app-controller/index.ts"),
      },
      {
        find: "@honua/app-platform/app",
        replacement: path.resolve(import.meta.dirname, "src/app/index.ts"),
      },
      {
        find: "@honua/app-platform/scene-workspace",
        replacement: path.resolve(import.meta.dirname, "src/scene-workspace/index.ts"),
      },
      {
        find: "@honua/app-platform/control-plane",
        replacement: path.resolve(import.meta.dirname, "src/control-plane/index.ts"),
      },
      {
        find: "@honua/sdk-js/client-compat",
        replacement: path.resolve(import.meta.dirname, "src/client-compat-entry.ts"),
      },
      {
        find: "@honua/sdk-js/migration",
        replacement: path.resolve(import.meta.dirname, "src/migration-entry.ts"),
      },
      {
        find: "@honua/sdk-js/expr",
        replacement: path.resolve(import.meta.dirname, "src/expr/index.ts"),
      },
      {
        find: "@honua/sdk-js/webmap",
        replacement: path.resolve(import.meta.dirname, "src/webmap/index.ts"),
      },
      {
        find: "@honua/sdk-js/filter-registry",
        replacement: path.resolve(import.meta.dirname, "src/filter-registry/index.ts"),
      },
      {
        find: "@honua/sdk-js/style",
        replacement: path.resolve(import.meta.dirname, "src/style/index.ts"),
      },
      {
        find: "@honua/sdk-js/map",
        replacement: path.resolve(import.meta.dirname, "src/map/index.ts"),
      },
      {
        find: "@honua/sdk-js/agent-tools",
        replacement: path.resolve(import.meta.dirname, "src/agent-tools/index.ts"),
      },
      {
        find: "@honua/sdk-js/agent-safety",
        replacement: path.resolve(import.meta.dirname, "src/agent-safety/index.ts"),
      },
      {
        find: "@honua/sdk-js/query-planner",
        replacement: path.resolve(import.meta.dirname, "src/query-planner/index.ts"),
      },
      {
        find: "@honua/sdk-js/contract",
        replacement: path.resolve(import.meta.dirname, "src/contract/index.ts"),
      },
      {
        find: "@honua/sdk-js/columnar-workflow",
        replacement: path.resolve(import.meta.dirname, "src/columnar-workflow/index.ts"),
      },
      {
        find: "@honua/sdk-js/query-planner",
        replacement: path.resolve(import.meta.dirname, "src/query-planner/index.ts"),
      },
      {
        find: "@honua/app-platform/controls",
        replacement: path.resolve(import.meta.dirname, "src/controls/index.ts"),
      },
      {
        find: "@honua/app-platform/collaboration",
        replacement: path.resolve(import.meta.dirname, "src/collaboration/index.ts"),
      },
      {
        find: "@honua/sdk-js/exploration",
        replacement: path.resolve(import.meta.dirname, "src/exploration/index.ts"),
      },
      {
        find: "@honua/sdk-js/geocoding",
        replacement: path.resolve(import.meta.dirname, "src/geocoding/index.ts"),
      },
      {
        find: "@honua/sdk-js/geometry",
        replacement: path.resolve(import.meta.dirname, "src/geometry/index.ts"),
      },
      {
        find: "@honua/app-platform/generated-app",
        replacement: path.resolve(import.meta.dirname, "src/generated-app/index.ts"),
      },
      {
        find: "@honua/sdk-js/honua",
        replacement: path.resolve(import.meta.dirname, "src/honua.ts"),
      },
      {
        find: "@honua/sdk-js/interactions",
        replacement: path.resolve(import.meta.dirname, "src/interactions/index.ts"),
      },
      {
        find: "@honua/sdk-js/realtime",
        replacement: path.resolve(import.meta.dirname, "src/realtime/index.ts"),
      },
      {
        find: "@honua/app-platform/operator",
        replacement: path.resolve(import.meta.dirname, "src/operator/index.ts"),
      },
      {
        find: "@honua/sdk-js/runtime",
        replacement: path.resolve(import.meta.dirname, "src/runtime/index.ts"),
      },
      {
        find: "@honua/app-platform/web-components",
        replacement: path.resolve(import.meta.dirname, "src/web-components/index.ts"),
      },
      {
        find: "@honua/sdk-js/react",
        replacement: path.resolve(import.meta.dirname, "src/react/index.ts"),
      },
      {
        find: "@honua/sdk-js/geoparquet",
        replacement: path.resolve(import.meta.dirname, "src/geoparquet/index.ts"),
      },
      {
        find: "@honua/sdk-js/source-schema",
        replacement: path.resolve(import.meta.dirname, "src/source-schema.ts"),
      },
      {
        find: "@honua/sdk-js/admin",
        replacement: path.resolve(import.meta.dirname, "src/admin/index.ts"),
      },
      {
        find: "@honua/sdk-js/scenes",
        replacement: path.resolve(import.meta.dirname, "src/scenes/index.ts"),
      },
      {
        find: "@honua/sdk-js/zarr",
        replacement: path.resolve(import.meta.dirname, "src/zarr/index.ts"),
      },
      {
        find: "@honua/sdk-js",
        replacement: path.resolve(import.meta.dirname, "src/index.ts"),
      },
    ],
  },
  test: {
    include: ["test/**/*.test.ts", "test/react/**/*.test.tsx"],
    exclude: ["dist/**", "node_modules/**"],
    globalSetup: ["test/prepared-sdk-artifacts.global-setup.mjs"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts", "examples/maplibre-quickstart/src/**/*.ts"],
      exclude: [
        "dist/**",
        "src/gen/**",
        "src/**/index.ts",
        "src/*-entry.ts",
        "src/honua.ts",
        "src/migration/cli.ts",
        "src/react/**",
        "examples/**/src/main.ts",
      ],
      thresholds: {
        lines: 75,
        functions: 75,
        branches: 60,
        statements: 75,
      },
    },
    // `--expose-gc` lets memory-sensitive harnesses take a collected baseline
    // instead of one polluted by earlier garbage. The columnar data-plane
    // benchmark fails closed without it rather than publishing a reading a
    // mid-run collection may have deflated. Exposing the collector does not by
    // itself change when V8 collects.
    execArgv: ["--expose-gc"],
    // Migration CLI tests execute one prepared dist tree and serialize their
    // child processes through the shared CLI lock. Keep file execution
    // serialized so the run-scoped SDK artifact remains immutable.
    fileParallelism: false,
    maxWorkers: ci ? 1 : undefined,
  },
});
