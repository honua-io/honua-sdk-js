/**
 * Loopback server for the packed-SDK workbench journey: the reference
 * workbench page (inline), its page module, the SDK served only out of the
 * extracted `npm pack` tarball, and a draft store that enforces optimistic
 * concurrency with `If-Match`, as a Honua draft endpoint does.
 *
 * @module
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolvePackedSdkPath } from "./packed-sdk-tarball.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAGE_MODULE = "/test/playwright/app-workbench-journey-page.mjs";

const WORKBENCH_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Reference workbench</title>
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

function send(response, status, body, contentType, headers = {}) {
  response.writeHead(status, { "content-type": contentType, "cache-control": "no-store", ...headers });
  response.end(body);
}

function sendJson(response, status, body, headers = {}) {
  send(response, status, JSON.stringify(body), "application/json; charset=utf-8", headers);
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
    const current = drafts.get(draftId);
    if (request.method === "GET") {
      if (!current) return sendJson(response, 404, { error: "no draft" });
      return sendJson(response, 200, current.document, { etag: current.etag, "x-draft-version": String(current.version) });
    }
    const ifMatch = request.headers["if-match"];
    const matches = current ? ifMatch === current.etag : ifMatch === "*";
    if (!matches) return sendJson(response, 412, { error: "stale", current: current?.etag ?? null });
    const version = (current?.version ?? 0) + 1;
    const etag = `"draft-${draftId}-${version}"`;
    drafts.set(draftId, { document: JSON.parse(await readBody(request)), version, etag });
    return sendJson(response, 200, { version: String(version) }, { etag });
  };
}

function serveStatic(response, pathname) {
  if (pathname === "/") return send(response, 200, WORKBENCH_PAGE, "text/html; charset=utf-8");
  const filePath = pathname === PAGE_MODULE ? path.join(projectRoot, PAGE_MODULE.slice(1)) : resolvePackedSdkPath(pathname);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return send(response, 404, "Not found", "text/plain; charset=utf-8");
  }
  return send(response, 200, fs.readFileSync(filePath), "text/javascript; charset=utf-8");
}

export function startWorkbenchJourneyServer() {
  const requests = [];
  const handleDraft = createDraftStore();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({ method: request.method, pathname: url.pathname });
    const draft = /^\/api\/drafts\/([a-z0-9-]+)$/.exec(url.pathname);
    const handled = draft ? handleDraft(request, response, draft[1]) : serveStatic(response, url.pathname);
    Promise.resolve(handled).catch((error) => send(response, 500, String(error), "text/plain; charset=utf-8"));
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
