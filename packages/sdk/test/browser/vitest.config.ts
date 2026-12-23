import { defineConfig, mergeConfig } from "vitest/config";
import workspace, { COMPLETE_RUN } from "../../../../vitest.config.js";

const config = mergeConfig(workspace, defineConfig({}));
config.test = {
  ...config.test,
  include: ["packages/*/test/browser/**/*.browser.ts"],
  setupFiles: [],
  reporters: COMPLETE_RUN,
};

export default config;
