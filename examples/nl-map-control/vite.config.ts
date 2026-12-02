import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import { queryEngineAssets } from "./engine-assets.mjs";

const exampleRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(exampleRoot, "../..");

export default defineConfig(async () => ({
  plugins: [await queryEngineAssets()],
  root: exampleRoot,
  envDir: exampleRoot,
  base: "./",
  resolve: {
    alias: [
      {
        find: "@honua/app-platform/web-components",
        replacement: path.resolve(repoRoot, "src/web-components/index.ts"),
      },
      {
        find: "@honua/sdk-js/agent-tools",
        replacement: path.resolve(repoRoot, "src/agent-tools/index.ts"),
      },
      {
        find: "@honua/sdk-js/runtime",
        replacement: path.resolve(repoRoot, "src/runtime/index.ts"),
      },
      {
        find: "@honua/sdk-js/contract",
        replacement: path.resolve(repoRoot, "src/contract/index.ts"),
      },
      {
        find: "@honua/sdk-js/cloud-native",
        replacement: path.resolve(repoRoot, "src/cloud-native/index.ts"),
      },
      {
        find: "@honua/sdk-js",
        replacement: path.resolve(repoRoot, "src/index.ts"),
      },
    ],
  },
  server: {
    host: "127.0.0.1",
    proxy: { "/api/ask-map": { target: "http://127.0.0.1:9879", changeOrigin: false } },
    fs: {
      allow: [repoRoot],
    },
  },
  preview: {
    host: "127.0.0.1",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
}));
