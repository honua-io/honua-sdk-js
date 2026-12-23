import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, type Page, type Route, chromium } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import type { PointLayer } from "../../../sdk/test/support/point-layer.js";
import { openPage } from "./open-page.js";

export const ORIGIN = "https://app.test";
export const LAYER_URL = `${ORIGIN}/rest/services/places/FeatureServer/0`;

interface OpenSuitePage {
  page: Page;
  problems: string[];
}

/** Give every test of a file its own page, and fail a test that leaves an unexpected error in the console. */
export function openPageForEachTest(): OpenSuitePage {
  const directory = mkdtempSync(join(tmpdir(), "honua-page-"));
  const opened = {} as OpenSuitePage;
  let browser: Browser;
  beforeAll(async () => {
    const root = resolve(import.meta.dirname, "../../../..");
    await bundlePage({ entry: resolve(import.meta.dirname, "page.ts"), root, outDir: directory });
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  beforeEach(async () => {
    Object.assign(opened, await openPage(browser, ORIGIN, directory));
  });
  afterEach(async () => {
    await opened.page.close();
    expect(opened.problems).toEqual([]);
  });
  return opened;
}

/** Decides what happens to a request, or leaves it to the layer. */
export type Interception = (route: Route, address: URL) => Promise<unknown> | undefined;

export interface ServedLayer {
  /** The size of every reply with features. */
  readonly replies: { readonly rows: number; readonly bytes: number }[];
  /** Change what happens to the requests from now on. */
  intercept(next: Interception): void;
}

/** Answer the requests for `LAYER_URL` from a layer in memory. */
export async function serveLayer(page: Page, layer: PointLayer): Promise<ServedLayer> {
  const replies: { rows: number; bytes: number }[] = [];
  let interception: Interception = () => undefined;
  await page.route(`${LAYER_URL}**`, async (route) => {
    const address = new URL(route.request().url());
    const answer = layer.answer(address) as { readonly features?: readonly { readonly geometry?: unknown }[] };
    const handled = interception(route, address);
    if (handled) {
      await handled;
      return;
    }
    if (answer.features?.[0]?.geometry) {
      replies.push({ rows: answer.features.length, bytes: JSON.stringify(answer).length });
    }
    // The page may have cancelled the request in the meantime.
    await route.fulfill({ json: answer }).catch(() => {});
  });
  return {
    replies,
    intercept: (next) => {
      interception = next;
    },
  };
}
