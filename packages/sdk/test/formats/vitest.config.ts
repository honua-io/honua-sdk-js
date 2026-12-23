import { defineConfig, mergeConfig } from "vitest/config";
import workspace from "../../../../vitest.config.js";

const config = mergeConfig(workspace, defineConfig({}));
config.test = {
  ...config.test,
  include: ["packages/*/test/formats/**/*.formats.ts"],
  setupFiles: [],
};

export default config;
