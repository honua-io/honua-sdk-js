import { defineConfig, mergeConfig } from "vitest/config";
import workspace from "../../../../vitest.config.js";

const config = mergeConfig(workspace, defineConfig({}));
config.test = { ...config.test, include: ["packages/*/test/browser/**/*.browser.ts"], setupFiles: [] };

export default config;
