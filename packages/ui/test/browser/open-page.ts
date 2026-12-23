import { join } from "node:path";
import type { Browser, Page, Request } from "@playwright/test";

const PAGE_PATH = "/honua-page/";
const PAGE_HTML = `<!doctype html>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="page.css">
<script type="module" src="page.js"></script>
<body style="margin: 0"></body>`;

export const BACKGROUND_LAYER = "test-background";
const BASEMAP = { version: 8, sources: {}, layers: [{ id: BACKGROUND_LAYER, type: "background" }] };

export interface OpenedPage {
  readonly page: Page;
  /** Every console error, uncaught error and unhandled rejection since the page opened. */
  readonly problems: string[];
}

const QUIET_MS = 500;
/** Longer than the fault proxy holds a reply. */
const TRAFFIC_DEADLINE_MS = 45_000;

/** Give the page time of its own for its timers and for the next frames of its map. A busy page takes longer. */
const letPageRun = (page: Page) =>
  page.evaluate(async (duration) => {
    await new Promise((done) => setTimeout(done, duration));
    for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
  }, QUIET_MS);

/** Wait until the page has had no request under way for a while. Its load state says nothing about later requests. */
export async function trafficSettles(page: Page, action: () => Promise<void>): Promise<void> {
  const underWay = new Set<Request>();
  let changes = 0;
  const start = (request: Request) => {
    underWay.add(request);
    changes += 1;
  };
  const end = (request: Request) => {
    underWay.delete(request);
    changes += 1;
  };
  page.on("request", start).on("requestfinished", end).on("requestfailed", end);
  try {
    await action();
    const deadline = Date.now() + TRAFFIC_DEADLINE_MS;
    let seen: number;
    do {
      if (Date.now() > deadline) throw new Error(`The page still waits for ${[...underWay].map((r) => r.url())}`);
      seen = changes;
      await letPageRun(page);
    } while (underWay.size > 0 || changes !== seen);
  } finally {
    page.off("request", start).off("requestfinished", end).off("requestfailed", end);
  }
}

/** Open the bundled page as a part of `origin`. Other origins only serve a basemap without places. */
export async function openPage(browser: Browser, origin: string, directory: string): Promise<OpenedPage> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`uncaught: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.fulfill({ json: BASEMAP }),
  );
  await page.route(`${origin}${PAGE_PATH}**`, (route) => {
    const file = new URL(route.request().url()).pathname.slice(PAGE_PATH.length);
    return file
      ? route.fulfill({ path: join(directory, file) })
      : route.fulfill({ contentType: "text/html", body: PAGE_HTML });
  });
  await page.goto(`${origin}${PAGE_PATH}`);
  await page.waitForFunction(() => "honua" in globalThis);
  return { page, problems };
}
