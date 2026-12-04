"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { chromium } = require("playwright");
const { PNG } = require(
  path.join(path.dirname(require.resolve("playwright-core/package.json")), "lib/utilsBundle.js"),
);

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const devices = {
  desktop: { viewport: { width: 1280, height: 720 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
  touch: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
const rgb = [37, 100, 168];

function makeOracle(seed, registration) {
  const revisions = [new Map(seed)];
  for (const batch of [registration.edits, registration.second]) {
    const amended = new Map(revisions.at(-1));
    for (const [id, note] of batch) {
      if (!amended.has(id)) throw new Error("Unknown registered row");
      amended.set(id, note);
    }
    revisions.push(amended);
  }
  const addedVisit = registration.edits.find(([id, note]) => revisions[0].get(id) !== null && note === null);
  const removedVisit = registration.edits.find(
    ([id, note]) => revisions[0].get(id) === null && note !== null,
  );
  const changedNote = registration.second.find(
    ([id, note]) => revisions[1].get(id) !== null && note !== null && revisions[1].get(id) !== note,
  );
  if (!addedVisit || !removedVisit || !changedNote) throw new Error("Unsupported registration controls");
  return { revisions, targets: [removedVisit[0], addedVisit[0], addedVisit[0]], changedId: changedNote[0] };
}

function runServer(snapshot, name, viewerDir) {
  const dist = path.join(path.dirname(require.resolve("maplibre-gl/package.json")), "dist");
  const assets = new Set([
    "maplibre-gl.mjs",
    "maplibre-gl-worker.mjs",
    "maplibre-gl-shared.mjs",
    "maplibre-gl.css",
  ]);
  return http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    res.setHeader("cache-control", "no-store");
    if (req.method === "GET" && pathname === "/snapshot.json") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(snapshot));
    } else if (req.method === "GET" && pathname === "/visit-interaction.mjs") {
      const module =
        name === "no-handler"
          ? "export function bindVisitDetails() {}"
          : fs.readFileSync(path.join(viewerDir, "visit-interaction.mjs"));
      res.writeHead(200, { "content-type": "text/javascript" }).end(module);
    } else if (req.method === "GET" && pathname === "/") {
      res
        .writeHead(200, { "content-type": "text/html" })
        .end(fs.readFileSync(path.join(viewerDir, "visit-recipient.html")));
    } else if (req.method === "GET" && pathname.startsWith("/lib/") && assets.has(pathname.slice(5))) {
      const name = pathname.slice(5);
      res.writeHead(200, { "content-type": name.endsWith(".css") ? "text/css" : "text/javascript" });
      fs.createReadStream(path.join(dist, name)).pipe(res);
    } else {
      res.writeHead(404).end();
    }
  });
}

function colorPixels(png, point) {
  const image = PNG.sync.read(png);
  const x = Math.round(point.x),
    y = Math.round(point.y);
  if (x < 2 || y < 2 || x + 2 >= image.width || y + 2 >= image.height)
    throw new Error("Target lies outside viewport");
  let count = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const offset = 4 * ((y + dy) * image.width + x + dx);
      if (rgb.every((value, channel) => Math.abs(image.data[offset + channel] - value) <= 12)) count++;
    }
  }
  return count;
}

async function observe(page, expected, targetId) {
  const position = [-157 + (targetId % 50) * 0.001, 21 + (targetId % 70) * 0.001];
  const point = await page.evaluate((coordinates) => {
    const pos = window.recipientMap.project(coordinates);
    const box = window.recipientMap.getCanvas().getBoundingClientRect();
    return { x: box.left + pos.x, y: box.top + pos.y };
  }, position);
  const image = await page.screenshot({ scale: "css", animations: "disabled" });
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  await page.evaluate(() => {
    document.addEventListener(
      "pointerdown",
      (event) => {
        window.deliveredPointer = event.isTrusted ? event.pointerType : "untrusted";
      },
      { once: true },
    );
    window.recipientMap.once("click", () => {
      window.mapClickDelivered = true;
    });
  });
  await (touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y));
  const detail = page.locator("#detail");
  await page.waitForFunction(() => window.mapClickDelivered === true, undefined, { timeout: 3000 });
  await detail
    .filter({ hasNotText: "Select a visit" })
    .waitFor({ timeout: 1500 })
    .catch((error) => {
      if (error.name !== "TimeoutError") throw error;
    });
  const raw = await detail.innerText();
  const box = await detail.boundingBox();
  const size = page.viewportSize();
  const detailVisible =
    !!box &&
    (await detail.isVisible()) &&
    box.x >= -1 &&
    box.y >= -1 &&
    box.x + box.width <= size.width + 1 &&
    box.y + box.height <= size.height + 1;
  let selected;
  if (raw.startsWith("{")) selected = JSON.parse(raw);
  const pixelCount = colorPixels(image, point);
  return {
    image,
    pixelCount,
    detailVisible,
    detailUpdated: raw !== "Select a visit",
    input: await page.evaluate(() => window.deliveredPointer),
    symbolVisible: pixelCount >= 18,
    selectionMatches:
      selected?.id === targetId &&
      Object.hasOwn(selected, "note") &&
      selected.note === expected.get(targetId),
  };
}

async function runCase(browser, input, reportDir) {
  const { device, name, snapshot, expected, targetId, changedId, viewerDir } = input;
  const start = performance.now();
  let requests = 0;
  const server = runServer(snapshot, name, viewerDir);
  server.on("request", () => requests++);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const context = await browser.newContext({ ...devices[device], serviceWorkers: "block" });
  const page = await context.newPage();
  let errors = 0,
    externalRequests = 0;
  page.on("response", (response) => {
    if (!response.ok()) errors++;
  });
  page.on("pageerror", () => errors++);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    externalRequests++;
    return route.abort();
  });
  try {
    await page.goto(origin);
    await page.waitForFunction(() => !!window.recipientMap, undefined, { timeout: 20000 });
    const result = await observe(page, expected, targetId);
    fs.writeFileSync(path.join(reportDir, device + "-" + name + ".png"), result.image, { mode: 0o600 });
    if (name.startsWith("revision-")) {
      await page.screenshot({
        path: path.join(reportDir, device + "-" + name + "-selected.png"),
        scale: "css",
      });
    }
    const sourceNotes = await page.evaluate(async (id) => {
      const map = window.recipientMap;
      const source = await map.getSource(map.getLayer("visits").source).getData();
      const rows = source.features.filter((row) => row.id === id && row.properties.objectid === id);
      if (rows.length !== 1 || !Object.hasOwn(rows[0].properties, "inspection_note")) return { found: false };
      return { found: true, note: rows[0].properties.inspection_note };
    }, changedId);
    const sourceNoteMatches = sourceNotes.found && sourceNotes.note === expected.get(changedId);
    const mapError = await page.evaluate(() => document.body.dataset.mapError === "true");
    return {
      device,
      name,
      symbolVisible: result.symbolVisible,
      matchedPixelsOf25: result.pixelCount,
      idAndNoteMatch: result.selectionMatches,
      detailVisible: result.detailVisible,
      detailUpdated: result.detailUpdated,
      input: result.input,
      changedSourceNoteMatches: sourceNoteMatches,
      pageErrors: errors + Number(mapError),
      externalRequests,
      loopbackRequests: requests,
      wallSeconds: Number(((performance.now() - start) / 1000).toFixed(3)),
    };
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

function classify(result) {
  if (
    !result.detailVisible ||
    result.pageErrors ||
    result.externalRequests ||
    result.input !== (result.device === "touch" ? "touch" : "mouse")
  )
    return false;
  if (result.name === "no-handler")
    return (
      result.symbolVisible &&
      !result.detailUpdated &&
      !result.idAndNoteMatch &&
      result.changedSourceNoteMatches
    );
  if (result.name === "invisible")
    return !result.symbolVisible && result.idAndNoteMatch && result.changedSourceNoteMatches;
  if (result.name === "stale-membership")
    return !result.symbolVisible && !result.idAndNoteMatch && result.changedSourceNoteMatches;
  if (result.name === "stale-note")
    return result.symbolVisible && result.idAndNoteMatch && !result.changedSourceNoteMatches;
  return result.symbolVisible && result.idAndNoteMatch && result.changedSourceNoteMatches;
}

async function main() {
  const [viewerDir, seed, registration, initial, membership, attributes, reportDir] = process.argv.slice(2);
  if (!reportDir)
    throw new Error(
      "Pass a private viewer directory, seed JSON, registered edits JSON, three snapshots in revision order, and a new private output directory.",
    );
  process.umask(0o077);
  fs.mkdirSync(reportDir, { mode: 0o700 });
  const oracle = makeOracle(read(seed), read(registration));
  const snapshots = [initial, membership, attributes].map(read);
  const invisible = structuredClone(snapshots[2]);
  invisible.map.mapSpec.layers.find((layer) => layer.id === "visits").paint["circle-opacity"] = 0;
  const cases = [
    ...snapshots.map((snapshot, i) => [`revision-${i}`, i, snapshot]),
    ["invisible", 2, invisible],
    ["no-handler", 2, snapshots[2]],
    ["stale-membership", 1, snapshots[0]],
    ["stale-note", 2, snapshots[1]],
  ];
  const options = { args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] };
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)
    options.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const started = performance.now();
  const browser = await chromium.launch(options);
  try {
    const results = [];
    for (const device of Object.keys(devices)) {
      for (const [name, revision, snapshot] of cases) {
        const result = await runCase(
          browser,
          {
            device,
            name,
            snapshot,
            viewerDir,
            expected: oracle.revisions[revision],
            targetId: oracle.targets[revision],
            changedId: oracle.changedId,
          },
          reportDir,
        );
        results.push({ ...result, expectedOutcomeObserved: classify(result) });
      }
    }
    const report = {
      engine: "Chromium " + browser.version(),
      maplibre: require("maplibre-gl/package.json").version,
      playwright: require("playwright/package.json").version,
      recipient: "private recipient viewer",
      viewportProfiles: devices,
      wallSeconds: Number(((performance.now() - started) / 1000).toFixed(3)),
      cases: results,
      passed: results.every((r) => r.expectedOutcomeObserved),
    };
    fs.writeFileSync(path.join(reportDir, "aggregate.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify({ passed: report.passed, completed: results.length }));
    if (!report.passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.name, error.message);
  process.exitCode = 1;
});
