import { expect, test } from "@playwright/test";

import { startWebComponentsFixtureServer } from "../fixtures/web-components-host/mock-server.mjs";

const HOSTS = {
  "controls.filter-builder": "honua-filter-builder",
  "controls.data-export": "honua-data-export",
  "controls.catalog-picker": "honua-catalog-picker",
  "controls.basemap-switcher": "honua-basemap-switcher",
  "controls.swipe-control": "honua-swipe-control",
  "controls.legend": "honua-controls-legend",
  "controls.layer-list": "honua-controls-layer-list",
  "web-components.map": "honua-map",
  "web-components.layer-list": "honua-layer-list",
  "web-components.legend": "honua-legend",
  "web-components.feature-table": "honua-feature-table",
  "web-components.feature-inspection": "honua-feature-inspection",
  "web-components.search": "honua-search",
  "web-components.editor": "honua-editor",
  "web-components.feature-editor": "honua-feature-editor",
  "web-components.chart": "honua-chart",
  "web-components.basemap-control": "honua-basemap-control",
  "web-components.bookmarks": "honua-bookmarks",
  "web-components.locate-control": "honua-locate-control",
  "web-components.measure-control": "honua-measure-control",
  "web-components.measurement": "honua-measurement",
  "web-components.time-slider": "honua-time-slider",
  "web-components.sketch-control": "honua-sketch-control",
  "web-components.print-export": "honua-print-export",
  "web-components.map-status": "honua-map-status",
  "web-components.action-panel": "honua-action-panel",
  "web-components.indicator": "honua-indicator",
  "web-components.nearby": "honua-nearby",
  "web-components.add-data": "honua-add-data",
  "web-components.sun-study": "honua-sun-study",
  "web-components.scene-measurement": "honua-scene-measurement",
  "web-components.scene-bookmarks": "honua-scene-bookmarks",
  "web-components.coordinate-conversion": "honua-coordinate-conversion",
  "web-components.feature-table-records": "honua-feature-table-records",
  "web-components.zoom": "honua-zoom",
  "web-components.scale-bar": "honua-scale-bar",
  "web-components.fullscreen": "honua-fullscreen",
  "web-components.attribution": "honua-attribution",
  "web-components.compass": "honua-compass",
  "web-components.home": "honua-home",
  "web-components.overview-map": "honua-overview-map",
  "web-components.zoom-slider": "honua-zoom-slider",
  "web-components.box-select": "honua-box-select",
  "web-components.split-map": "honua-split-map",
};

const MAP_BOUND_TAGS = [
  "honua-zoom",
  "honua-scale-bar",
  "honua-fullscreen",
  "honua-attribution",
  "honua-compass",
  "honua-home",
  "honua-overview-map",
  "honua-zoom-slider",
  "honua-box-select",
  "honua-split-map",
];

async function waitForDemoReady(page) {
  await expect
    .poll(async () =>
      page.evaluate(() => Boolean(window.__HONUA_WEB_COMPONENTS_DEMO__?.ready && document.querySelector("honua-map")?.map)),
    )
    .toBe(true);
}

test("detached catalog components are collectible", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  const client = await page.context().newCDPSession(page);
  try {
    await page.goto(`${server.url}?controls-layer-list=1`);
    await waitForDemoReady(page);
    await client.send("HeapProfiler.enable");

    const failures = [];
    for (const [id, tag] of Object.entries(HOSTS)) {
      await page.evaluate((elementTag) => {
        const element = document.createElement(elementTag);
        if (elementTag === "honua-filter-builder") {
          element.draft = {
            ownerId: "memory",
            sourceId: "towns",
            fields: [{ name: "people", type: "number" }],
            rows: [{ field: "people", operator: "gte", value: "10" }],
          };
        }
        if (elementTag !== "honua-map") element.setAttribute("for", "missing-memory-map");
        document.body.append(element);
        window.__HONUA_MEMORY_REF__ = new WeakRef(element);
        element.remove();
      }, tag);

      try {
        await expect(async () => {
          await client.send("HeapProfiler.collectGarbage");
          const collected = await page.evaluate(() => window.__HONUA_MEMORY_REF__?.deref() === undefined);
          expect(collected).toBe(true);
        }).toPass({ intervals: [50, 100, 100], timeout: 5_000 });
      } catch {
        failures.push(id);
      }
    }

    expect(failures, `retained components: ${failures.join(", ")}`).toEqual([]);
  } finally {
    await client.detach();
    await server.close();
  }
});

test("map-bound chrome and classic controls release listeners, DOM nodes, and references on reassignment and unmount", async ({
  page,
}) => {
  const server = await startWebComponentsFixtureServer();
  const client = await page.context().newCDPSession(page);
  try {
    await page.goto(`${server.url}?controls-layer-list=1`);
    await waitForDemoReady(page);
    await client.send("HeapProfiler.enable");

    const report = await page.evaluate((tags) => {
      const liveMap = document.querySelector("honua-map")?.map;
      if (!liveMap) throw new Error("Expected live MapLibre map on <honua-map>");

      const snapshotMapListeners = (map) => {
        const counts = {};
        for (const [event, list] of Object.entries(map._listeners ?? {})) {
          if (Array.isArray(list) && list.length > 0) counts[event] = list.length;
        }
        return counts;
      };

      const createTrackedMap = () => {
        const listeners = new Map();
        const canvas = document.createElement("canvas");
        const container = document.createElement("div");
        return {
          getCanvas: () => canvas,
          getContainer: () => container,
          zoomIn: () => {},
          zoomOut: () => {},
          getZoom: () => 11,
          setZoom: () => {},
          getMinZoom: () => 0,
          getMaxZoom: () => 22,
          getCenter: () => ({ lng: -157.86, lat: 21.3 }),
          getBearing: () => 0,
          getPitch: () => 0,
          getBounds: () => ({
            getWest: () => -158,
            getSouth: () => 21,
            getEast: () => -157.5,
            getNorth: () => 21.5,
          }),
          jumpTo: () => {},
          easeTo: () => {},
          fitBounds: () => {},
          unproject: ([x, y]) => ({ lng: -157.86 + x * 0.001, lat: 21.3 - y * 0.001 }),
          queryRenderedFeatures: () => [],
          getStyle: () => ({ sources: { secondary: { attribution: "Secondary Map" } } }),
          on(event, fn) {
            let set = listeners.get(event);
            if (!set) {
              set = new Set();
              listeners.set(event, set);
            }
            set.add(fn);
          },
          off(event, fn) {
            listeners.get(event)?.delete(fn);
          },
          activeListenerCount() {
            let total = 0;
            for (const set of listeners.values()) total += set.size;
            return total;
          },
        };
      };

      const baselineLiveListeners = snapshotMapListeners(liveMap);
      const secondaryMap = createTrackedMap();
      const tertiaryMap = createTrackedMap();
      const host = document.createElement("div");
      host.id = "memory-leak-map-bound-host";
      document.body.append(host);

      const refs = [];
      const mounted = [];
      for (const tag of tags) {
        const el = document.createElement(tag);
        host.append(el);
        if (tag === "honua-compass") {
          el.view = { rotation: 15, goTo: () => liveMap.easeTo({ bearing: 0 }) };
        } else if (tag === "honua-home") {
          el.view = { goTo: () => liveMap.easeTo({ center: [-157.86, 21.3], zoom: 11 }) };
          el.viewpoint = { center: [-157.86, 21.3], zoom: 11 };
        } else if (tag === "honua-split-map") {
          el.leftMap = liveMap;
          el.rightMap = secondaryMap;
        } else {
          if (tag === "honua-attribution") el.attributions = ["Memory Test"];
          el.map = liveMap;
        }
        mounted.push({ tag, el, hasShadow: Boolean(el.shadowRoot && el.shadowRoot.children.length > 0) });
        refs.push({ tag, ref: new WeakRef(el) });
      }

      const listenersWhileBoundToLive = snapshotMapListeners(liveMap);

      // Reassign every map-bound control to secondary/tertiary maps and assert liveMap has 0 leaked listeners.
      for (const { tag, el } of mounted) {
        if (tag === "honua-compass" || tag === "honua-home") {
          el.view = { rotation: 0, goTo: () => {} };
        } else if (tag === "honua-split-map") {
          el.leftMap = secondaryMap;
          el.rightMap = tertiaryMap;
        } else {
          el.map = secondaryMap;
        }
      }
      const listenersAfterReassign = snapshotMapListeners(liveMap);
      const secondaryCountBeforeUnmount = secondaryMap.activeListenerCount();

      // Unmount all elements and remove host container.
      for (const { el } of mounted) el.remove();
      host.remove();

      const listenersAfterUnmount = snapshotMapListeners(liveMap);
      const secondaryAfterUnmount = secondaryMap.activeListenerCount();
      const tertiaryAfterUnmount = tertiaryMap.activeListenerCount();
      const remainingDomNodes = document.querySelectorAll("#memory-leak-map-bound-host").length;

      window.__HONUA_MAP_BOUND_REFS__ = refs;
      return {
        mountedCount: mounted.length,
        missingShadow: mounted.filter((entry) => !entry.hasShadow).map((entry) => entry.tag),
        baselineLiveListeners,
        listenersWhileBoundToLive,
        listenersAfterReassign,
        secondaryCountBeforeUnmount,
        listenersAfterUnmount,
        secondaryAfterUnmount,
        tertiaryAfterUnmount,
        remainingDomNodes,
      };
    }, MAP_BOUND_TAGS);

    expect(report.mountedCount).toBe(MAP_BOUND_TAGS.length);
    expect(report.missingShadow).toEqual([]);
    expect(report.listenersAfterReassign).toEqual(report.baselineLiveListeners);
    expect(report.secondaryCountBeforeUnmount).toBeGreaterThan(0);
    expect(report.listenersAfterUnmount).toEqual(report.baselineLiveListeners);
    expect(report.secondaryAfterUnmount).toBe(0);
    expect(report.tertiaryAfterUnmount).toBe(0);
    expect(report.remainingDomNodes).toBe(0);

    await expect(async () => {
      await client.send("HeapProfiler.collectGarbage");
      const retained = await page.evaluate(() =>
        (window.__HONUA_MAP_BOUND_REFS__ ?? []).filter((entry) => entry.ref.deref() !== undefined).map((entry) => entry.tag),
      );
      expect(retained, `retained map-bound components: ${retained.join(", ")}`).toEqual([]);
    }).toPass({ intervals: [50, 100, 100], timeout: 5_000 });
  } finally {
    await client.detach();
    await server.close();
  }
});
