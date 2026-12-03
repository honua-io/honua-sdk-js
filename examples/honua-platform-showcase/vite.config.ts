import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { retainLocalSideEffects } from "../shared/vite-side-effects.js";

const exampleRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(exampleRoot, "../..");

export default defineConfig({
  root: exampleRoot,
  plugins: [retainLocalSideEffects()],
  envDir: exampleRoot,
  resolve: {
    alias: [
      { find: "@honua/sdk-js/honua", replacement: path.resolve(repoRoot, "src/honua.ts") },
      { find: "@honua/sdk-js/map", replacement: path.resolve(repoRoot, "src/map/index.ts") },
      { find: "@honua/sdk-js/cloud-native", replacement: path.resolve(repoRoot, "src/cloud-native/index.ts") },
      {
        find: "@honua/app-platform/web-components",
        replacement: path.resolve(repoRoot, "src/web-components/index.ts"),
      },
      { find: "@honua/sdk-js", replacement: path.resolve(repoRoot, "src/index.ts") },
    ],
  },
  server: {
    host: "127.0.0.1",
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: path.resolve(exampleRoot, "dist"),
    emptyOutDir: true,
  },
});
