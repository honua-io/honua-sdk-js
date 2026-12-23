import { defineConfig, mergeConfig } from "vitest/config";
import workspace, { COMPLETE_RUN } from "../../../../vitest.config.js";

const config = mergeConfig(workspace, defineConfig({}));
config.test = {
  ...config.test,
  include: ["packages/*/test/browser/**/*.browser.ts"],
  setupFiles: [],
  reporters: COMPLETE_RUN,
  testTimeout: 60_000,
  // A software renderer on a shared machine takes its time.
  expect: { poll: { timeout: 15_000 } },
};

export default config;
