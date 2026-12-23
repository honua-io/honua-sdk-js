import { expect, it } from "vitest";
import { findDirectNetworkCalls } from "../../../scripts/lib/request-path.mjs";

const MODULE = "packages/sdk/src/geocoding/index.ts";

it.each([
  "await fetch(url)",
  "const send = globalThis.fetch;",
  "options.fetch(url)",
  "new WebSocket(url)",
  "new EventSource(url)",
  "new XMLHttpRequest()",
  "navigator.sendBeacon(url)",
  "geotiff.fromUrl(url)",
])("refuses %s in an ordinary module", (code) => {
  expect(findDirectNetworkCalls(MODULE, code)).toHaveLength(1);
});

it.each([
  "readonly fetch?: typeof globalThis.fetch;",
  "// fetch(url) is not used here",
  "/** Never `fetch(url)`. */",
  "fetchImpl(url)",
])("allows %s", (code) => {
  expect(findDirectNetworkCalls(MODULE, code)).toEqual([]);
});

it.each(["packages/sdk/src/http.ts", "packages/sdk/src/stream-connection.ts"])("allows network calls in %s", (path) => {
  expect(findDirectNetworkCalls(path, "fetch(url); new WebSocket(url)")).toEqual([]);
});
