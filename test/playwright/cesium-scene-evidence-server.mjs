/**
 * Loopback server for the packed-SDK Cesium evidence lanes.
 *
 * The SDK is served only from the extracted `npm pack` tarball (`/sdk/...`);
 * nothing under the repository's `dist/` is reachable. CesiumJS and MapLibre are
 * the consumer's own peer installs, served from `node_modules`. Each lane adds
 * its own routes (a protected scene, an editable feature service, 3D assets),
 * and every request is recorded with its full URL and headers so a lane can
 * assert what actually went over the wire.
 *
 * @module
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packedSdkPackage, resolvePackedSdkPath } from "./packed-sdk-tarball.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const MIME_TYPES = Object.freeze({
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".glb": "model/gltf-binary",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ktx2": "image/ktx2",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
});

const PEER_PREFIXES = ["/node_modules/cesium/Build/Cesium/", "/node_modules/maplibre-gl/dist/"];

const BROWSER_MODULES = new Set([
  "/test/playwright/cesium-scene-evidence-constants.mjs",
  "/test/playwright/cesium-scene-evidence-page.mjs",
  "/test/playwright/cesium-symbology-fixtures.mjs",
  "/test/playwright/cesium-symbology-lane.mjs",
  "/test/playwright/cesium-symbology-tilesets.mjs",
  "/test/playwright/cesium-protected-scene-lane.mjs",
  "/test/playwright/cesium-scene-edit-lane.mjs",
  "/test/playwright/cesium-scene-edit-sync.mjs",
  "/test/playwright/cesium-scene-edit-proposals.mjs",
]);

function resolveStaticPath(requestPath) {
  if (requestPath === "/") return path.join(projectRoot, "test/playwright/cesium-scene-evidence.html");
  const packed = resolvePackedSdkPath(requestPath);
  if (packed) return packed;
  if (BROWSER_MODULES.has(requestPath) || PEER_PREFIXES.some((prefix) => requestPath.startsWith(prefix))) {
    const resolved = path.resolve(projectRoot, requestPath.slice(1));
    return resolved.startsWith(`${projectRoot}${path.sep}`) ? resolved : null;
  }
  return null;
}

function createExchange(request, response, origin) {
  const url = new URL(request.url ?? "/", origin);
  const send = (status, body, contentType = "application/json; charset=utf-8") => {
    response.writeHead(status, { "content-type": contentType, "cache-control": "no-store" });
    response.end(body);
  };
  return {
    request,
    url,
    origin,
    send,
    sendJson: (status, body) => send(status, Buffer.from(JSON.stringify(body), "utf8")),
    readText: () => readTextBody(request),
    readJson: async () => {
      const text = await readTextBody(request);
      return text === "" ? {} : JSON.parse(text);
    },
  };
}

async function readTextBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function serveStatic(exchange) {
  const filePath = resolveStaticPath(exchange.url.pathname);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
  const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
  exchange.send(200, fs.readFileSync(filePath), contentType);
  return true;
}

async function dispatch(exchange, routes) {
  for (const route of routes) {
    if (await route.handle(exchange)) return;
  }
  if (serveStatic(exchange)) return;
  exchange.send(404, "Not found", "text/plain; charset=utf-8");
}

/**
 * Bind the server on an ephemeral loopback port. `createRoutes(origin)` builds
 * each lane's handlers once the origin (and so every absolute asset URL) is known.
 */
export function startSceneEvidenceServer(createRoutes) {
  const sdk = packedSdkPackage();
  const requests = [];
  let routes = [];
  const server = http.createServer((request, response) => {
    const exchange = createExchange(request, response, origin());
    requests.push({ method: request.method, url: exchange.url.href, headers: { ...request.headers } });
    dispatch(exchange, routes).catch((error) => exchange.send(500, String(error), "text/plain; charset=utf-8"));
  });
  const origin = () => `http://127.0.0.1:${server.address().port}`;
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      routes = createRoutes(origin());
      resolve({
        url: `${origin()}/`,
        origin: origin(),
        sdkIdentity: sdk.identity,
        requests,
        close: () =>
          new Promise((done) => {
            server.close(() => done(undefined));
            server.closeAllConnections();
          }),
      });
    });
  });
}
