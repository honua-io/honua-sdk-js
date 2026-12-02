import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

async function startDemoServer(configFile) {
  const server = await createServer({
    configFile,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error(`Vite server for ${configFile} did not expose a local URL.`);
  return { server, url };
}

async function verifyDemoPanZoom(page, spec) {
  const { server, url } = await startDemoServer(spec.configFile);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${url}?offline=1`);
    await expect.poll(() => page.evaluate((k) => window[k]?.ready === true, spec.stateKey), { timeout: 30_000 }).toBe(true);
    for (const tag of ["honua-zoom", "honua-home", "honua-scale-bar", "honua-map-status"]) {
      await expect(page.locator(tag)).toBeVisible();
    }
    await spec.checkUi(page);
    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate((k) => window[k]?.getCamera?.(), spec.stateKey),
    });
  } finally {
    await server.close();
  }
}

test("Honua Platform Showcase exercises gRPC/REST toggle, branch switch, workspace widgets, and pan/zoom", async ({ page }) => {
  await verifyDemoPanZoom(page, {
    configFile: "examples/honua-platform-showcase/vite.config.ts",
    stateKey: "__HONUA_PLATFORM_SHOWCASE__",
    checkUi: async (p) => {
      await p.locator("#mode-rest").click();
      await expect(p.locator("#telemetry-line")).toContainText("REST JSON");
      await p.locator("#branch-toggle").click();
      await expect(p.locator("#telemetry-line")).toContainText("coastal-2026-q4");
      await p.locator("#toggle-workspace").click();
      await expect(p.locator("honua-chart")).toBeVisible();
      await expect(p.locator("honua-print-export")).toBeVisible();
      await p.locator("#close-workspace").click();
    },
  });
});

test("Printing & Static Map Studio exports via PrintingClient and renders StaticMapClient URL", async ({ page }) => {
  await verifyDemoPanZoom(page, {
    configFile: "examples/printing-static-map/vite.config.ts",
    stateKey: "__HONUA_PRINT_DEMO__",
    checkUi: async (p) => {
      await p.locator("#run-print").click();
      await expect(p.locator("#print-result")).toContainText("honolulu-sheet.pdf");
      await expect(p.locator("#static-url")).toContainText("/static/honolulu-harbor/");
      await expect(p.locator("honua-print-export")).toBeVisible();
    },
  });
});

test("Routing & Isochrones mounts nearby and directions controls with pan/zoom", async ({ page }) => {
  await verifyDemoPanZoom(page, {
    configFile: "examples/routing-isochrones/vite.config.ts",
    stateKey: "__HONUA_ROUTING_DEMO__",
    checkUi: async (p) => {
      await expect(p.locator("honua-nearby")).toBeVisible();
      await expect(p.locator("honua-directions")).toBeVisible();
    },
  });
});

test("Offline Replica & Sync downloads AOI, queues edits, and resolves conflict", async ({ page }) => {
  await verifyDemoPanZoom(page, {
    configFile: "examples/offline-replica-sync/vite.config.ts",
    stateKey: "__HONUA_OFFLINE_SYNC_DEMO__",
    checkUi: async (p) => {
      await p.locator("#download-region").click();
      await expect(p.locator("#sync-status")).toContainText("AOI downloaded");
      await p.locator("#queue-edit").click();
      await p.locator("#sync-queue").click();
      await expect(p.locator("#conflict-box")).toBeVisible();
      await p.locator("#resolve-local").click();
      await expect(p.locator("#sync-status")).toContainText("Resolved (Keep Local)");
    },
  });
});

test("Zarr, H3 & GP Analytics switches depth slices, GP ops, and transport", async ({ page }) => {
  await verifyDemoPanZoom(page, {
    configFile: "examples/zarr-h3-analytics/vite.config.ts",
    stateKey: "__HONUA_ZARR_H3_DEMO__",
    checkUi: async (p) => {
      await p.locator("#depth-select").selectOption("deep");
      await p.locator("#transport-rest").click();
      await expect(p.locator("#zarr-summary")).toContainText("deep");
      await expect(p.locator("#zarr-summary")).toContainText("REST JSON");
      await expect(p.locator("honua-chart")).toBeVisible();
    },
  });
});
