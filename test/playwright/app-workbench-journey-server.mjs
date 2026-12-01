/**
 * Loopback server for the packed-SDK workbench journey: the reference
 * workbench page (inline), its page module, `@honua/app-platform` served only
 * out of its extracted `npm pack` tarball, and a draft store that enforces optimistic
 * concurrency with `If-Match`, as a Honua draft endpoint does.
 *
 * @module
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolvePackedAppPlatformPath, resolvePackedSplitSdkPath } from "./packed-app-platform-tarball.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAGE_MODULE = "/test/playwright/app-workbench-journey-page.mjs";

const WORKBENCH_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Reference workbench</title>
    <script type="importmap">
      {
        "imports": {
          "@honua/sdk": "/honua-sdk/index.js",
          "@honua/sdk/contract": "/honua-sdk/contract/index.js"
        }
      }
    </script>
    <style>
      body { font: 16px/1.5 system-ui, sans-serif; margin: 1rem; color: #1b1f24; background: #ffffff; }
      [role="toolbar"] button[aria-pressed="true"] { outline: 3px solid #1b4f8a; }
      section { border: 1px solid #5b6470; margin: 0.5rem 0; padding: 0.5rem; }
    </style>
  </head>
  <body>
    <main id="workbench"><h1>Reference workbench</h1></main>
    <script type="module" src="${PAGE_MODULE}"></script>
  </body>
</html>
`;

const TEXT = "text/plain; charset=utf-8";

function send(response, { status, body, contentType, headers = {} }) {
  response.writeHead(status, { "content-type": contentType, "cache-control": "no-store", ...headers });
  response.end(body);
}

function sendJson(response, { status, body, headers = {} }) {
  send(response, { status, body: JSON.stringify(body), contentType: "application/json; charset=utf-8", headers });
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** One draft, versioned: a PUT must name the current ETag (or `*` for a new draft). */
function createDraftStore() {
  const drafts = new Map();
  return async function handleDraft(request, response, draftId) {
    const document = request.method === "PUT" ? JSON.parse(await readBody(request)) : undefined;
    // Compare and commit with no await in between, so two writes naming one ETag cannot both land.
    const current = drafts.get(draftId);
    if (request.method === "GET") {
      if (!current) return sendJson(response, { status: 404, body: { error: "no draft" } });
      const headers = { etag: current.etag, "x-draft-version": String(current.version) };
      return sendJson(response, { status: 200, body: current.document, headers });
    }
    const ifMatch = request.headers["if-match"];
    const matches = current ? ifMatch === current.etag : ifMatch === "*";
    if (!matches) return sendJson(response, { status: 412, body: { error: "stale", current: current?.etag ?? null } });
    const version = (current?.version ?? 0) + 1;
    const etag = `"draft-${draftId}-${version}"`;
    drafts.set(draftId, { document, version, etag });
    return sendJson(response, { status: 200, body: { version: String(version) }, headers: { etag } });
  };
}

function serveStatic(response, pathname) {
  if (pathname === "/") return send(response, { status: 200, body: WORKBENCH_PAGE, contentType: "text/html; charset=utf-8" });
  const filePath =
    pathname === PAGE_MODULE
      ? path.join(projectRoot, PAGE_MODULE.slice(1))
      : resolvePackedAppPlatformPath(pathname) ?? resolvePackedSplitSdkPath(pathname);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return send(response, { status: 404, body: "Not found", contentType: TEXT });
  }
  const contentType = filePath.endsWith(".json")
    ? "application/json; charset=utf-8"
    : "text/javascript; charset=utf-8";
  return send(response, { status: 200, body: fs.readFileSync(filePath), contentType });
}

export function startWorkbenchJourneyServer() {
  const requests = [];
  const handleDraft = createDraftStore();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({ method: request.method, pathname: url.pathname });
    const draft = /^\/api\/drafts\/([a-z0-9-]+)$/.exec(url.pathname);
    const handled = draft ? handleDraft(request, response, draft[1]) : serveStatic(response, url.pathname);
    Promise.resolve(handled).catch((error) => send(response, { status: 500, body: String(error), contentType: TEXT }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      resolve({
        origin,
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
