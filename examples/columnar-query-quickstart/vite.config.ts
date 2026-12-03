import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { retainLocalSideEffects } from "../shared/vite-side-effects.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  root: "examples/columnar-query-quickstart",
  plugins: [retainLocalSideEffects()],
  resolve: {
    alias: {
      "@honua/app-platform/web-components": path.resolve(repoRoot, "src/web-components/index.ts"),
      "@honua/sdk-js/cloud-native": path.resolve(repoRoot, "src/cloud-native/index.ts"),
    },
  },
  server: { port: 5193, fs: { allow: [repoRoot] } },
});
