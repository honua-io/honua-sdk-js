import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@honua/geometry",
        replacement: path.resolve(import.meta.dirname, "../../src/geometry/index.ts"),
      },
      {
        find: "@honua/sdk-js/geometry",
        replacement: path.resolve(import.meta.dirname, "../../src/geometry/index.ts"),
      },
    ],
  },
  test: {
    include: ["test/**/*.test.ts", "../../test/geometry/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
  },
});
