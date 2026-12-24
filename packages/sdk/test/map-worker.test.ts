import { expect, it } from "vitest";
import { workerAddress } from "../src/map-worker.js";

const INSTALLED = "http://localhost:5173/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs";

it.each([
  "http://localhost:5173/node_modules/@honua/sdk/dist/maplibre-gl/dist/maplibre-gl-worker.mjs",
  "http://localhost:5173/node_modules/.pnpm/sdk/node_modules/@honua/sdk/dist/maplibre-gl/dist/maplibre-gl-worker.mjs",
])("finds the worker of a development server where the map library is installed: %s", (assumed) => {
  expect(workerAddress(assumed)).toBe(INSTALLED);
});

it.each([
  "https://app.example/assets/maplibre-gl-worker-Cx1.mjs",
  "https://app.example/maplibre-gl/dist/maplibre-gl-worker.mjs?v=2",
  INSTALLED,
])("keeps the address that a bundler wrote: %s", (written) => {
  expect(workerAddress(written)).toBe(written);
});
