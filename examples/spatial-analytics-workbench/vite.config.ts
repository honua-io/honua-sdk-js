import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { retainLocalSideEffects } from "../shared/vite-side-effects.js";

const exampleRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(exampleRoot, "../..");

export default defineConfig({
  root: exampleRoot,
  plugins: [retainLocalSideEffects()],
  resolve: {
    alias: [
      { find: "@honua/app-platform/app-workspace", replacement: path.resolve(repoRoot, "src/app-workspace/index.ts") },
      {
        find: "@honua/app-platform/web-components",
        replacement: path.resolve(repoRoot, "src/web-components/index.ts"),
      },
      { find: "@honua/sdk-js/contract", replacement: path.resolve(repoRoot, "src/contract/index.ts") },
      { find: "@honua/sdk-js/runtime", replacement: path.resolve(repoRoot, "src/runtime/index.ts") },
      { find: "@honua/sdk-js/honua", replacement: path.resolve(repoRoot, "src/honua.ts") },
      { find: "@honua/sdk-js", replacement: path.resolve(repoRoot, "src/index.ts") },
    ],
  },
  server: {
    host: "127.0.0.1",
    fs: { allow: [repoRoot] },
  },
  preview: {
    host: "127.0.0.1",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
