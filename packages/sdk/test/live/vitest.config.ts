import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import workspace, { COMPLETE_RUN } from "../../../../vitest.config.js";

const config = mergeConfig(workspace, defineConfig({}));
config.test = {
  ...config.test,
  include: ["packages/*/test/live/**/*.server.test.ts"],
  exclude: configDefaults.exclude,
  setupFiles: [],
  reporters: COMPLETE_RUN,
  // The files share one server, one fault proxy and one writable layer.
  fileParallelism: false,
  testTimeout: 60_000,
  hookTimeout: 60_000,
  expect: { poll: { timeout: 15_000 } },
};

export default config;
