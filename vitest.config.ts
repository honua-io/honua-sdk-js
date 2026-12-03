import path from "node:path";

import { defineConfig } from "vitest/config";

const SERIAL_PREPARED_SPECS = [
  "test/agent-safety-performance.test.ts",
  "test/coding-agent-eval-harness.test.ts",
  "test/columnar-absolute-measurement.test.ts",
  "test/columnar-aggregate-bench.test.ts",
  "test/columnar-data-plane-bench.test.ts",
  "test/columnar-million-feature-bench.test.ts",
  "test/columnar-producer-bench.test.ts",
  "test/flagship-runtime-performance.test.ts",
  "test/honua-dual-protocol-runtime.test.ts",
  "test/migration-cli-content-webmap.test.ts",
  "test/migration-cli-content.test.ts",
  "test/migration-cli-corpus-evidence.test.ts",
  "test/migration-cli-demo.test.ts",
  "test/migration-cli-fixtures.test.ts",
  "test/migration-cli-matrix.test.ts",
  "test/migration-cli-reconcile.test.ts",
  "test/migration-cli-target.test.ts",
  "test/migration-e2e.test.ts",
  "test/migration-esri-leaflet-runtime.test.ts",
  "test/migration-feature-table-demo-runtime.test.ts",
  "test/migration-real-sample-runtime.test.ts",
  "test/migration-runtime-smoke.test.ts",
  "test/migration-workbench-artifacts-security.test.ts",
  "test/migration-workbench-artifacts.test.ts",
  "test/prepared-sdk-artifacts.test.ts",
];

export default defineConfig({
  resolve: {
    alias: [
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
        find: "@honua/app-platform/controls",
        replacement: path.resolve(import.meta.dirname, "src/controls/index.ts"),
      },
      {
        find: "@honua/app-platform/collaboration",
        replacement: path.resolve(import.meta.dirname, "src/collaboration/index.ts"),
      },
      {
        find: "@honua/app-platform/generated-app",
        replacement: path.resolve(import.meta.dirname, "src/generated-app/index.ts"),
      },
      {
        find: "@honua/app-platform/operator",
        replacement: path.resolve(import.meta.dirname, "src/operator/index.ts"),
      },
      {
        find: "@honua/app-platform/web-components",
        replacement: path.resolve(import.meta.dirname, "src/web-components/index.ts"),
      },
      {
        find: "@honua/sdk-js/geoparquet/node",
        replacement: path.resolve(import.meta.dirname, "src/geoparquet/node.ts"),
      },
      {
        find: "@honua/sdk-js/cloud-native",
        replacement: path.resolve(import.meta.dirname, "src/cloud-native/index.ts"),
      },
      {
        find: "@honua/sdk-js/client-compat",
        replacement: path.resolve(import.meta.dirname, "src/client-compat-entry.ts"),
      },
      {
        find: "@honua/sdk-js/grpc-web",
        replacement: path.resolve(import.meta.dirname, "src/grpc-web.ts"),
      },
      {
        find: "@honua/sdk-js/auth",
        replacement: path.resolve(import.meta.dirname, "src/core/auth/index.ts"),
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
        find: "@honua/sdk-js/contract",
        replacement: path.resolve(import.meta.dirname, "src/contract/index.ts"),
      },
      {
        find: "@honua/sdk-js/geocoding",
        replacement: path.resolve(import.meta.dirname, "src/geocoding/index.ts"),
      },
      {
        find: "@honua/sdk-js/routing",
        replacement: path.resolve(import.meta.dirname, "src/routing/index.ts"),
      },
      {
        find: "@honua/sdk-js/geometry",
        replacement: path.resolve(import.meta.dirname, "src/geometry/index.ts"),
      },
      {
        find: "@honua/sdk-js/honua",
        replacement: path.resolve(import.meta.dirname, "src/honua.ts"),
      },
      {
        find: "@honua/sdk-js/realtime",
        replacement: path.resolve(import.meta.dirname, "src/realtime/index.ts"),
      },
      {
        find: "@honua/sdk-js/offline",
        replacement: path.resolve(import.meta.dirname, "src/offline/index.ts"),
      },
      {
        find: "@honua/sdk-js/runtime",
        replacement: path.resolve(import.meta.dirname, "src/runtime/index.ts"),
      },
      {
        find: "@honua/sdk-js/react",
        replacement: path.resolve(import.meta.dirname, "src/react/index.ts"),
      },
      {
        find: "@honua/sdk-js/cli",
        replacement: path.resolve(import.meta.dirname, "src/cli/main.ts"),
      },
      {
        find: "@honua/sdk-js/admin",
        replacement: path.resolve(import.meta.dirname, "src/admin/index.ts"),
      },
      {
        find: "@honua/sdk-js",
        replacement: path.resolve(import.meta.dirname, "src/index.ts"),
      },
    ],
  },
  test: {
    globalSetup: ["test/prepared-sdk-artifacts.global-setup.mjs"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts", "src/**/*.tsx", "examples/maplibre-quickstart/src/**/*.ts"],
      exclude: [
        "dist/**",
        "src/gen/**",
        "src/**/index.ts",
        "src/*-entry.ts",
        "src/honua.ts",
        "src/migration/cli.ts",
        "examples/**/src/main.ts",
      ],
      thresholds: {
        lines: 75,
        functions: 75,
        branches: 60,
        statements: 75,
      },
    },
    execArgv: ["--expose-gc"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
          exclude: ["dist/**", "node_modules/**", ...SERIAL_PREPARED_SPECS],
          fileParallelism: true,
          maxWorkers: 4,
        },
      },
      {
        extends: true,
        test: {
          name: "migration-cli",
          include: SERIAL_PREPARED_SPECS,
          exclude: ["dist/**", "node_modules/**"],
          fileParallelism: false,
          maxWorkers: 1,
        },
      },
    ],
  },
});
