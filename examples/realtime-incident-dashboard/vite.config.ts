import { createSampleViteConfig } from "../_kit/vite.config.js";

export default createSampleViteConfig(import.meta.url, {
  sdkEntrypoints: [
    "@honua/sdk-js/contract",
    "@honua/sdk-js/honua",
    "@honua/sdk-js/realtime",
    "@honua/sdk-js/runtime",
    "@honua/sdk-js/style",
  ],
  appPlatformEntrypoints: ["@honua/app-platform/web-components"],
});
