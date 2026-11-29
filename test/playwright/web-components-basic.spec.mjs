import { expect, test } from "@playwright/test";

import { startWebComponentsFixtureServer } from "../fixtures/web-components-host/mock-server.mjs";
import { contrast } from "../contrast.ts";

test.setTimeout(90_000);

test("native controls-kit layer list toggles from real keyboard input", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(`${server.url}?controls-layer-list=1`);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    await page.evaluate(() => {
      const map = document.querySelector("honua-map").map;
      const list = document.createElement("honua-controls-layer-list");
      list.id = "controls-layer-list-keyboard-fixture";
      list.map = map;
      list.overlays = [{ id: "incidents", label: "Public safety incidents", layers: ["incident-points"] }];
      document.body.append(list);
    });

    const checkbox = page.locator("#controls-layer-list-keyboard-fixture").locator('input[type="checkbox"]');
    await expect(checkbox).toBeChecked();
    await checkbox.focus();
    await page.keyboard.press("Space");
    await expect(checkbox).not.toBeChecked();
    await expect
      .poll(async () =>
        page.evaluate(() => document.querySelector("honua-map").map.getLayoutProperty("incident-points", "visibility")),
      )
      .toBe("none");
  } finally {
    await server.close();
  }
});

test("time slider scrubber is keyboard-operable and drives the temporal playback controller", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    // The scrubber lives inside an open shadow root; Playwright's CSS engine
    // pierces it, so this is the same node a keyboard user reaches.
    const scrubber = page.locator("honua-time-slider#incident-time [data-time-slider]");
    await expect(scrubber).toHaveAttribute("role", "slider");
    await expect(scrubber).toHaveAttribute("aria-orientation", "horizontal");
    await expect(scrubber).toHaveAttribute("tabindex", "0");

    const bounds = await scrubber.evaluate((element) => ({
      min: Number(element.getAttribute("aria-valuemin")),
      max: Number(element.getAttribute("aria-valuemax")),
      now: Number(element.getAttribute("aria-valuenow")),
    }));
    expect(bounds.max).toBeGreaterThan(bounds.min);
    expect(bounds.now).toBe(bounds.min);
    const step = (bounds.max - bounds.min) / 12; // 14-day extent, 2-day window, 1-day step

    await scrubber.focus();
    // Real key events, not synthetic clicks: this is the gate's whole point.
    await scrubber.press("ArrowRight");
    await expect(scrubber).toHaveAttribute("aria-valuenow", String(bounds.min + step));
    await scrubber.press("PageUp");
    await expect(scrubber).toHaveAttribute("aria-valuenow", String(bounds.min + 11 * step));
    await scrubber.press("End");
    await expect(scrubber).toHaveAttribute("aria-valuenow", String(bounds.max));
    await scrubber.press("Home");
    await expect(scrubber).toHaveAttribute("aria-valuenow", String(bounds.min));

    // The keyboard reached the controller, not just the element's own state.
    const applied = await page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.temporalWindows ?? []);
    expect(applied.length).toBeGreaterThanOrEqual(4);
    expect(applied.at(-1)).toBe(bounds.min);
    // The keyboard gesture is reported as its own source; the controller's own
    // asynchronous frame lands right behind it as a `tick`, so assert against
    // the whole log rather than the last line.
    const timeEvents = await page.evaluate(() =>
      (window.__HONUA_WEB_COMPONENTS_DEMO__?.events ?? []).filter((entry) => entry.startsWith("time:")),
    );
    expect(timeEvents.some((entry) => entry.startsWith("time:keyboard:"))).toBe(true);
    await expect(page.locator("#event-log")).toHaveText(/^time:/);

    // The state updates the keyboard caused did not move focus off the slider.
    const focused = await page.evaluate(() => {
      const host = document.querySelector("honua-time-slider#incident-time");
      return host?.shadowRoot?.activeElement?.getAttribute("role") ?? null;
    });
    expect(focused).toBe("slider");

    const toggle = page.locator("honua-time-slider#incident-time [data-time-toggle]");
    await toggle.focus();
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  } finally {
    await server.close();
  }
});

test("time slider window presets, histogram and reduced-motion autoplay work in a real browser", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    const day = 24 * 60 * 60 * 1000;
    await page.evaluate((dayMs) => {
      const slider = document.querySelector("honua-time-slider#incident-time");
      const start = slider.extent.start;
      slider.setAttribute("window-presets", "1d,2d,all");
      slider.histogram = Array.from({ length: 7 }, (_, index) => ({
        start: start + index * 2 * dayMs,
        end: start + (index + 1) * 2 * dayMs,
        count: index + 1,
      }));
    }, day);

    const host = page.locator("honua-time-slider#incident-time");
    const scrubber = host.locator("[data-time-slider]");
    const preset = host.locator("[data-time-preset]");
    await expect(preset).toHaveValue(String(2 * day));
    await expect(host.locator(".histogram-bar")).toHaveCount(7);
    await expect(host.locator(".histogram-bar[data-in-window]")).toHaveCount(1);
    await expect(scrubber).toHaveAttribute("aria-describedby", "honua-time-slider-histogram-summary");
    await expect(host.locator("[data-time-histogram-summary]")).toHaveText("1 of 28 features in the periods this window overlaps");

    await preset.focus();
    await preset.selectOption("all");
    await expect(scrubber).toHaveAttribute("aria-disabled", "true");
    await expect(host.locator("[data-time-toggle]")).toBeDisabled();
    await expect(host.locator(".histogram-bar[data-in-window]")).toHaveCount(7);
    await expect(host.locator("[data-time-histogram-summary]")).toHaveText("28 of 28 features in the periods this window overlaps");

    await preset.selectOption(String(day));
    await expect(scrubber).toHaveAttribute("aria-disabled", "false");
    await scrubber.focus();
    await scrubber.press("End");
    await expect(scrubber).toHaveAttribute("aria-valuenow", String(await scrubber.getAttribute("aria-valuemax")));
    const presetEvents = await page.evaluate(() =>
      (window.__HONUA_WEB_COMPONENTS_DEMO__?.events ?? []).filter((entry) => entry.startsWith("time:preset:")),
    );
    expect(presetEvents.length).toBeGreaterThanOrEqual(2);

    const autoplayed = async () =>
      page.evaluate(() => {
        const bound = document.querySelector("honua-time-slider#incident-time").playback;
        bound.pause();
        const extra = document.createElement("honua-time-slider");
        extra.setAttribute("autoplay", "");
        let suppressed = false;
        extra.addEventListener("honua-time-playback-change", (event) => {
          if (event.detail.autoplaySuppressed) suppressed = true;
        });
        document.body.append(extra);
        extra.playback = bound;
        const result = { playing: bound.playing, suppressed };
        bound.pause();
        extra.remove();
        return result;
      });
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await autoplayed()).toEqual({ playing: false, suppressed: true });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect(await autoplayed()).toEqual({ playing: true, suppressed: false });
  } finally {
    await server.close();
  }
});

test("locate control tracks a mocked geolocation with a marker, accuracy ring and denial status", async ({
  page,
  context,
}) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await context.grantPermissions(["geolocation"], { origin: server.url });
    await context.setGeolocation({ longitude: -157.86, latitude: 21.3, accuracy: 40 });
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    await page.evaluate(() => {
      const locate = document.createElement("honua-locate-control");
      locate.id = "tracking-locate";
      locate.setAttribute("for", "ops-map");
      locate.setAttribute("track", "");
      locate.setAttribute("show-position", "");
      window.__LOCATE_FIXES__ = [];
      locate.addEventListener("honua-locate-position", (event) => {
        window.__LOCATE_FIXES__.push(event.detail);
      });
      document.body.append(locate);
    });

    const trackButton = page.locator("#tracking-locate").getByRole("button", { name: "Track location" });
    await trackButton.focus();
    await trackButton.press("Enter");
    await expect.poll(async () => page.evaluate(() => window.__LOCATE_FIXES__.length)).toBeGreaterThanOrEqual(1);
    const first = await page.evaluate(() => window.__LOCATE_FIXES__[0]);
    expect(first.tracking).toBe(true);
    expect(first.position).toMatchObject({ longitude: -157.86, latitude: 21.3, accuracy: 40 });
    await expect(page.locator("#tracking-locate").getByRole("button", { name: "Stop tracking" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const overlayLayers = () =>
      page.evaluate(() =>
        document
          .querySelector("honua-map")
          .map.getStyle()
          .layers.filter((layer) => layer.id.startsWith("honua-locate-position-"))
          .map((layer) => layer.type),
      );
    await expect.poll(overlayLayers).toEqual(["fill", "line", "circle"]);

    await context.setGeolocation({ longitude: -157.85, latitude: 21.31, accuracy: 15 });
    await expect
      .poll(async () => page.evaluate(() => document.querySelector("#tracking-locate").position?.longitude))
      .toBe(-157.85);
    const ranked = await page.evaluate(() =>
      document
        .querySelector("#tracking-locate")
        .sortByDistance([
          { id: "far", geometry: { type: "Point", coordinates: [-157.7, 21.3] } },
          { id: "near", geometry: { type: "Point", coordinates: [-157.85, 21.31] } },
        ])
        .map((entry) => entry.feature.id),
    );
    expect(ranked).toEqual(["near", "far"]);

    await page.locator("#tracking-locate").getByRole("button", { name: "Stop tracking" }).click();
    await expect(page.locator("#tracking-locate").getByRole("button", { name: "Track location" })).toBeVisible();

    await context.clearPermissions();
    await page.evaluate(() => {
      const locate = document.createElement("honua-locate-control");
      locate.id = "denied-locate";
      locate.setAttribute("for", "ops-map");
      document.body.append(locate);
    });
    await page.locator("#denied-locate").getByRole("button", { name: "Use location" }).click();
    await expect(page.locator("#denied-locate section")).toHaveAttribute("data-locate-reason", "denied");
    await expect(page.locator("#denied-locate [role='status']")).not.toHaveText("Requesting location.");
  } finally {
    await server.close();
  }
});

test("controller-driven layer list responds to focused Space and Enter activation", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    const layerList = page.locator("honua-layer-list");
    const visibility = layerList.locator("input[data-layer-id='incident-points']");
    await expect(visibility).toBeChecked();
    await visibility.focus();
    await page.keyboard.press("Space");

    await expect(visibility).not.toBeChecked();
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.layerVisible("incident-points")))
      .toBe(false);
    await expect(layerList.locator("input[data-layer-id='incident-points']")).not.toBeChecked();

    const reorder = layerList.locator("button[data-move='up:incident-points']");
    await expect(reorder).toBeEnabled();
    await reorder.focus();
    await page.keyboard.press("Enter");

    await expect(page.locator("#event-log")).toHaveText("reorder:incident-points:zoning-districts,incident-points,incident-halos");
    await expect
      .poll(async () =>
        page.locator("honua-layer-list").evaluate((element) =>
          [...(element.shadowRoot?.querySelectorAll("[data-layer-row]") ?? [])].map((row) => row.getAttribute("data-layer-row")),
        ),
      )
      .toEqual(["zoning-districts", "incident-points", "incident-halos"]);
  } finally {
    await server.close();
  }
});

test("sketch control is keyboard-operable, exposes pressed state and snaps through the engine", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    await page.evaluate(() => {
      const snappingConfigs = [];
      window.__SKETCH_SNAPPING_CONFIGS__ = snappingConfigs;
      const controller = {
        getState: () => ({ status: "ready" }),
        subscribe: () => ({ remove() {} }),
        canMeasure: () => false,
        canSketch: () => true,
        setMeasureMode: (mode) => Promise.resolve({ mode, status: "unsupported" }),
        setSketchMode: (mode) => Promise.resolve({ mode, status: "ready" }),
        setSketchSnapping: (config) => snappingConfigs.push(config),
      };
      const sketch = document.createElement("honua-sketch-control");
      sketch.dataset.snappingProbe = "sketch";
      sketch.setAttribute("label", "Parcel sketch");
      sketch.snappingOptions = { enabled: true, distance: 6 };
      sketch.controller = controller;
      sketch.addEventListener("honua-sketch-change", (event) => {
        sketch.dataset.lastMode = event.detail.mode;
      });
      document.body.append(sketch);
    });

    const sketch = page.locator("honua-sketch-control[data-snapping-probe='sketch']");
    const modes = sketch.getByRole("group", { name: "Parcel sketch" });
    await expect(modes.getByRole("button")).toHaveCount(4);
    await modes.getByRole("button", { name: "Off" }).focus();
    for (const name of ["Point", "Line", "Polygon"]) {
      await page.keyboard.press("Tab");
      await expect(modes.getByRole("button", { name })).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(sketch).toHaveAttribute("data-last-mode", "polygon");
    await expect(modes.getByRole("button", { name: "Polygon", pressed: true })).toBeVisible();
    await expect(modes.getByRole("button", { name: "Point", pressed: false })).toBeVisible();

    await expect
      .poll(async () => page.evaluate(() => window.__SKETCH_SNAPPING_CONFIGS__.at(-1)))
      .toMatchObject({ enabled: true, tolerance: 6, kinds: ["vertex", "edge"] });
    const placed = await sketch.evaluate((element) => [
      element.addVertex({ x: 0, y: 0 }),
      element.addVertex({ x: 100, y: 0 }),
      element.addVertex({ x: 50, y: 4 }),
      element.addVertex({ x: 50, y: 40 }),
    ]);
    expect(placed).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
    ]);
  } finally {
    await server.close();
  }
});

test("feature table keeps keyboard selection deterministic across reconnect", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    const table = page.locator("honua-feature-table");
    const firstCell = table.locator("tbody tr[data-feature-id='101'] [role='gridcell']").first();
    await expect(firstCell).toBeVisible();
    await firstCell.focus();
    await firstCell.press("ArrowDown");

    await expect
      .poll(async () =>
        table.evaluate((element) => {
          const active = element.shadowRoot?.activeElement;
          return active?.closest("tr")?.getAttribute("data-feature-id");
        }),
      )
      .toBe("102");

    await table.evaluate((element) => {
      element.setAttribute("data-selection-event-count", "0");
      element.addEventListener("honua-selection-change", () => {
        const count = Number(element.getAttribute("data-selection-event-count") ?? "0");
        element.setAttribute("data-selection-event-count", String(count + 1));
      });
      element.remove();
      document.body.append(element);
    });

    const reconnectedCell = table.locator("tbody tr[data-feature-id='102'] [role='gridcell']").first();
    await expect(reconnectedCell).toBeVisible();
    await reconnectedCell.focus();
    await reconnectedCell.press("Enter");
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.selectedFeatureId))
      .toBe("102");

    await expect(table).toHaveAttribute("data-selection-event-count", "1");
  } finally {
    await server.close();
  }
});

test("production feature editor visual baseline is reproducible", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => customElements.get("honua-feature-editor") !== undefined)).toBe(true);

    await page.evaluate(() => {
      const editor = document.createElement("honua-feature-editor");
      editor.id = "visual-feature-editor";
      editor.setAttribute("for", "ops-map");
      editor.setAttribute("source", "incidents");
      document.body.append(editor);
    });
    const editor = page.locator("#visual-feature-editor");
    await expect(editor).toBeVisible();
    await expect(editor).toHaveScreenshot("feature-editor.png", {
      animations: "disabled",
      caret: "hide",
    });
  } finally {
    await server.close();
  }
});

test("web components compose map, layers, legend, table, search, and editor state", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const server = await startWebComponentsFixtureServer();
  try {
    await page.addInitScript(() => {
      Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, value: undefined });
    });
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapNonBlank())).toBe(true);

    await expect(page.locator("honua-map canvas")).toHaveCount(1);
    await expect(page.locator("honua-layer-list").getByText("Incident response halos")).toBeVisible();
    await expect(page.locator("honua-legend").getByText("High priority")).toBeVisible();
    // Derive-mode rows parsed from the zoning layer's match expression,
    // including the fallback color row.
    await expect(page.locator("honua-legend").getByText("Residential")).toBeVisible();
    await expect(page.locator("honua-legend").getByText("Open-Park")).toBeVisible();
    await expect(page.locator("honua-legend").getByText("Other")).toBeVisible();
    await expect(page.locator("honua-feature-table").getByText("Harbor response district")).toBeVisible();
    await expect(page.locator("honua-editor").getByText("Source metadata marks incidents read-only.")).toBeVisible();
    await expect(page.locator("honua-editor button[data-action='save']")).toBeDisabled();
    await expect(page.locator("honua-chart").getByText("High")).toBeVisible();
    await expect(page.locator("honua-basemap-switcher").getByRole("radio", { name: "Dark" })).toBeVisible();
    await expect(page.locator("honua-basemap-switcher").getByRole("radio", { name: "Light" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("honua-bookmarks").getByRole("button", { name: "Home" })).toBeVisible();
    await expect(page.locator("honua-locate-control").getByRole("button", { name: "Use location" })).toBeVisible();
    await expect(
      page.locator("honua-measure-control").getByText("Measurement is disabled because no geometry provider is configured"),
    ).toBeVisible();
    await expect(
      page.locator("honua-sketch-control").getByText("Sketching is disabled because no geometry provider is configured"),
    ).toBeVisible();
    await expect(page.locator("honua-measure-control").getByRole("button", { name: "Distance" })).toBeDisabled();
    await expect(page.locator("honua-sketch-control").getByRole("button", { name: "Point" })).toBeDisabled();
    await expect(page.locator("honua-print-export").getByRole("button", { name: "Snapshot" })).toBeVisible();
    await expect(page.locator("honua-map-status").getByText("Honua demo data")).toBeVisible();
    await expect(page.locator("honua-action-panel").getByRole("button", { name: "Refresh sources" })).toBeVisible();

    const harborPoint = await mapPoint(page, [-157.87, 21.31]);
    await page.mouse.move(harborPoint.x, harborPoint.y);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.events.includes("hover:101")))
      .toBe(true);
    await page.mouse.click(harborPoint.x, harborPoint.y);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.selectedFeatureId))
      .toBe(101);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.events.includes("click:101")))
      .toBe(true);

    const initialViewportEvents = await page.evaluate(
      () => window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0,
    );
    await page.locator("honua-map").getByLabel("Zoom in").click();
    await expect
      .poll(async () =>
        page.evaluate(
          (before) =>
            (window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0) >
            before,
          initialViewportEvents,
        ),
      )
      .toBe(true);
    await page.waitForTimeout(500);
    const baselineViewportEvents = await page.evaluate(
      (before) =>
        (window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0) -
        before,
      initialViewportEvents,
    );

    const zoomIn = page.locator("honua-map").getByLabel("Zoom in");
    await zoomIn.focus();
    await page.locator("honua-map").evaluate((element) => {
      const viewport = element.controller?.getState().viewport ?? {};
      for (let index = 0; index < 4; index += 1) {
        element.controller?.setViewport({ ...viewport, zoom: (viewport.zoom ?? 0) + index / 10 });
      }
    });
    await expect
      .poll(async () => page.locator("honua-map").evaluate((element) => element.shadowRoot?.activeElement?.getAttribute("aria-label")))
      .toBe("Zoom in");
    await page.waitForTimeout(500);
    const viewportEventsBeforeClick = await page.evaluate(
      () => window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0,
    );
    await zoomIn.click();
    await expect
      .poll(async () =>
        page.evaluate(
          (before) =>
            (window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0) -
            before,
          viewportEventsBeforeClick,
        ),
      )
      .toBe(baselineViewportEvents);

    const viewportEventsBeforeKey = await page.evaluate(
      () => window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0,
    );
    await zoomIn.press("Enter");
    await expect
      .poll(async () =>
        page.evaluate(
          (before) =>
            (window.__HONUA_WEB_COMPONENTS_DEMO__?.events.filter((event) => event.startsWith("viewport:")).length ?? 0) -
            before,
          viewportEventsBeforeKey,
        ),
      )
      .toBe(baselineViewportEvents);

    await page.getByLabel("Public safety incidents").uncheck();
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.layerVisible("incident-points")))
      .toBe(false);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("incident-points")))
      .toBe(false);
    await expect(page.locator("#event-log")).toHaveText("layer:incident-points:false");

    // follow-layer-visibility: hiding the zoning layer hides its derived
    // legend section; re-showing it brings the section back.
    await page.getByLabel("Zoning districts").uncheck();
    await expect(page.locator("honua-legend").getByText("Residential")).toBeHidden();
    await page.getByLabel("Zoning districts").check();
    await expect(page.locator("honua-legend").getByText("Residential")).toBeVisible();

    await page.locator("#incident-search").getByRole("textbox", { name: "Search" }).fill("harbor");
    await page.keyboard.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("search:harbor:1");
    await expect
      .poll(async () =>
        page.locator("#incident-search").evaluate((element) => element.shadowRoot?.activeElement?.id),
      )
      .toBe("honua-search-input");
    await page.getByRole("button", { name: "Harbor response district" }).click();
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.selectedFeatureId))
      .toBe(101);
    await expect(page.locator("honua-editor").getByText("Harbor response district")).toBeVisible();

    await page.locator("honua-feature-table tbody tr[data-feature-id='102']").focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.selectedFeatureId))
      .toBe("102");
    await expect(
      page.locator("honua-feature-table tbody tr[aria-selected='true']").getByText("Kakaako utility corridor"),
    ).toBeVisible();

    await page.locator("honua-feature-table").evaluate((element) => element.setAttribute("filter-text", "kakaako"));
    await expect(page.locator("#event-log")).toHaveText("filter:incidents:kakaako");
    await expect(page.locator("honua-feature-table").getByText("Ala Moana shelter route")).toHaveCount(0);

    const darkBasemap = page.locator("honua-basemap-switcher").getByRole("radio", { name: "Dark" });
    await darkBasemap.focus();
    await darkBasemap.press("Space");
    await expect(page.locator("#event-log")).toHaveText("basemap:dark");
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("base-dark")))
      .toBe(true);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("base-light")))
      .toBe(false);
    await expect(page.locator("honua-basemap-switcher").getByRole("radio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await page.locator("honua-basemap-switcher").getByRole("radio", { name: "Terrain" }).click();
    await expect(page.locator("#event-log")).toHaveText("basemap:terrain");
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("base-terrain")))
      .toBe(true);
    await expect
      .poll(async () =>
        page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("base-terrain-contours")),
      )
      .toBe(true);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.mapLayerVisible("base-dark")))
      .toBe(false);

    const harborBookmark = page.locator("honua-bookmarks").getByRole("button", { name: "Harbor" });
    await harborBookmark.focus();
    await harborBookmark.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("bookmark:harbor");

    const locateButton = page.locator("honua-locate-control").getByRole("button", { name: "Use location" });
    await locateButton.focus();
    await locateButton.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("locate:ready");

    const snapshotButton = page.locator("honua-print-export").getByRole("button", { name: "Snapshot" });
    await snapshotButton.focus();
    await snapshotButton.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("export:png:unsupported");

    const refreshButton = page.locator("honua-action-panel").getByRole("button", { name: "Refresh sources" });
    await refreshButton.focus();
    await refreshButton.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("action:refresh:ready");

    const fullscreenButton = page.locator("honua-map-status").getByRole("button", { name: "Fullscreen" });
    await fullscreenButton.focus();
    await fullscreenButton.press("Enter");
    await expect(page.locator("#event-log")).toHaveText("fullscreen:unsupported");

    await page.evaluate(() => {
      const controller = {
        getState: () => ({ status: "ready" }),
        subscribe: () => ({ remove() {} }),
        canMeasure: () => true,
        canSketch: () => true,
        setMeasureMode: (mode) => Promise.resolve({ mode, status: "ready" }),
        setSketchMode: (mode) => Promise.resolve({ mode, status: "ready" }),
      };
      const measure = document.createElement("honua-measure-control");
      measure.dataset.keyboardProbe = "measure";
      measure.controller = controller;
      measure.addEventListener("honua-measure-change", (event) => {
        measure.dataset.lastMode = event.detail.mode;
      });
      const sketch = document.createElement("honua-sketch-control");
      sketch.dataset.keyboardProbe = "sketch";
      sketch.controller = controller;
      sketch.addEventListener("honua-sketch-change", (event) => {
        sketch.dataset.lastMode = event.detail.mode;
      });
      document.body.append(measure, sketch);
    });
    const measureDistance = page.locator("honua-measure-control[data-keyboard-probe='measure']").getByRole("button", {
      name: "Distance",
    });
    await measureDistance.focus();
    await measureDistance.press("Enter");
    await expect(page.locator("honua-measure-control[data-keyboard-probe='measure']")).toHaveAttribute(
      "data-last-mode",
      "distance",
    );
    const sketchPoint = page.locator("honua-sketch-control[data-keyboard-probe='sketch']").getByRole("button", {
      name: "Point",
    });
    await sketchPoint.focus();
    await sketchPoint.press("Enter");
    await expect(page.locator("honua-sketch-control[data-keyboard-probe='sketch']")).toHaveAttribute(
      "data-last-mode",
      "point",
    );

    await page.evaluate(() => {
      const model = {
        sourceId: "incidents",
        status: "ready",
        capabilities: { canCreate: true, canUpdate: true, canDelete: true, readOnly: false },
      };
      const controller = {
        getState: () => ({
          status: "ready",
          editor: model,
          selection: { feature: { id: 101, sourceId: "incidents", title: "Harbor response district" } },
        }),
        subscribe: () => ({ remove() {} }),
        applyEdit: () => Promise.resolve(model),
      };
      const editor = document.createElement("honua-editor");
      editor.dataset.keyboardProbe = "editor";
      editor.controller = controller;
      editor.addEventListener("honua-edit-change", (event) => {
        editor.dataset.lastOperation = event.detail.request.operation;
      });
      document.body.append(editor);
    });
    const newEditor = page.locator("honua-editor[data-keyboard-probe='editor']").getByRole("button", { name: "New" });
    await newEditor.focus();
    await newEditor.press("Enter");
    await expect(page.locator("honua-editor[data-keyboard-probe='editor']")).toHaveAttribute(
      "data-last-operation",
      "create",
    );

    await page.evaluate(() => {
      const switcher = document.createElement("honua-basemap-switcher");
      switcher.dataset.keyboardProbe = "controls-basemap";
      switcher.bases = [
        { id: "probe-one", label: "Probe one", kind: "vector", sources: {}, layers: [] },
        { id: "probe-two", label: "Probe two", kind: "vector", sources: {}, layers: [] },
      ];
      switcher.addEventListener("change", (event) => {
        switcher.dataset.lastValue = event.detail.value;
      });
      document.body.append(switcher);
    });
    const probeOne = page
      .locator("honua-basemap-switcher[data-keyboard-probe='controls-basemap']")
      .getByRole("radio", { name: "Probe one" });
    await probeOne.focus();
    await probeOne.press("ArrowRight");
    await expect(page.locator("honua-basemap-switcher[data-keyboard-probe='controls-basemap']")).toHaveAttribute(
      "data-last-value",
      "probe-two",
    );

    const teardown = await page.locator("honua-map").evaluate((element) => {
      element.remove();
      return {
        connected: element.isConnected,
        hasCanvas: element.shadowRoot?.querySelector("canvas") !== null,
        hasMap: element.map !== undefined,
        hasRuntime: element.runtime !== undefined,
      };
    });
    expect(teardown).toEqual({ connected: false, hasCanvas: false, hasMap: false, hasRuntime: false });

    expect(pageErrors).toEqual([]);
  } finally {
    await server.close();
  }
});

test("honua-map package-url failures render persistent status text", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => customElements.get("honua-map") !== undefined)).toBe(true);

    const statusText = await page.evaluate(async () => {
      const element = document.createElement("honua-map");
      element.setAttribute("src", "/__missing-map-package__.json");
      document.body.append(element);
      await new Promise((resolve) => element.addEventListener("honua-map-error", resolve, { once: true }));
      return element.shadowRoot?.querySelector(".map__status")?.textContent ?? "";
    });

    expect(statusText).not.toBe("Loading map document");
    expect(statusText.length).toBeGreaterThan(0);
  } finally {
    await server.close();
  }
});

async function mapPoint(page, lngLat) {
  return await page.locator("honua-map").evaluate((element, coordinate) => {
    const map = element.map;
    const host = element.shadowRoot?.querySelector(".map__renderer");
    if (!map?.project || !host) throw new Error("MapLibre map is not ready.");
    const point = map.project(coordinate);
    const rect = host.getBoundingClientRect();
    return { x: rect.left + point.x, y: rect.top + point.y };
  }, lngLat);
}

test("filter builder keyboard editing emits the canonical query and count", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await page.evaluate(async () => {
      await customElements.whenDefined("honua-filter-builder");
      const element = document.createElement("honua-filter-builder");
      element.id = "filter-test";
      element.draft = { ownerId: "filters", sourceId: "towns", fields: [{ name: "people", type: "number" }, { name: "name", type: "string" }, { name: "observed", type: "datetime" }], rows: [] };
      element.countRows = async () => 12;
      element.addEventListener("honua-filter-change", (event) => { window.__filterProjection = event.detail; });
      document.body.prepend(element);
    });
    const control = page.locator("#filter-test");
    await control.getByRole("button", { name: "Add filter" }).focus();
    await page.keyboard.press("Enter");
    await expect(control.locator("[data-field]")).toBeFocused();
    await control.locator("[data-operator]").selectOption("gte");
    await control.locator("[data-value]").fill("42");
    await control.getByRole("button", { name: "Apply filters" }).focus();
    await page.keyboard.press("Enter");
    await expect(control.getByRole("button", { name: "Apply filters" })).toBeFocused();
    await expect(control.locator("output")).toHaveText("12 matching rows");
    await expect(control.locator("pre")).toHaveText("people >= 42");
    expect(await page.evaluate(() => window.__filterProjection.query.filter)).toMatchObject({ kind: "comparison", operator: "gte" });
    await control.locator("[data-value]").fill("NaN");
    await control.getByRole("button", { name: "Apply filters" }).click();
    await expect(control.locator("output")).toContainText("Filters were not applied");
    await expect(control.getByRole("button", { name: "Apply filters" })).toBeFocused();
    await expect(control.locator("pre")).toHaveText("people >= 42");
    await control.getByRole("button", { name: "Remove filter 1" }).click();
    await expect(control.getByRole("button", { name: "Add filter" })).toBeFocused();
    await control.getByRole("button", { name: "Apply filters" }).click();
    expect(await page.evaluate(() => window.__filterProjection.query)).toEqual({});
  } finally { await server.close(); }
});

test("filter builder combines extent and time, escapes labels and preserves edits while counting", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(server.url);
    await page.evaluate(async () => {
      await customElements.whenDefined("honua-filter-builder");
      const element = document.createElement("honua-filter-builder");
      element.id = "filter-test";
      element.draft = { ownerId: "filters", sourceId: "towns", fields: [{ name: "name", label: '<img src=x onerror="window.__unsafe = true">', type: "string" }, { name: "observed", type: "datetime" }], rows: [{ field: "name", operator: "eq", value: "Town" }] };
      element.countRows = () => new Promise((resolve) => { window.__finishCount = resolve; });
      document.body.prepend(element);
    });
    const control = page.locator("#filter-test");
    await control.locator("[data-extent]").check();
    for (const [index, bound] of [-158, 20, -157, 22].entries()) await control.locator("[data-bound]").nth(index).fill(String(bound));
    await control.locator("[data-time-field]").selectOption("observed");
    await control.locator("[data-start]").fill("2026-01-01T00:00:00Z");
    await control.locator("[data-end]").fill("2026-02-01T00:00:00Z");
    await control.getByRole("button", { name: "Apply filters" }).click();
    await expect(control.locator("pre")).toContainText("S_INTERSECTS");
    await expect(control.locator("pre")).toContainText("observed BETWEEN");
    await control.locator("[data-value]").fill("Unsubmitted edit");
    await page.evaluate(() => window.__finishCount(3));
    await expect(control.locator("output")).toHaveText("3 matching rows");
    await expect(control.locator("[data-value]")).toHaveValue("Unsubmitted edit");
    expect(await control.locator("img").count()).toBe(0);
    expect(await control.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    if (process.env.HONUA_FILTER_SCREENSHOT) await control.screenshot({ path: process.env.HONUA_FILTER_SCREENSHOT });
  } finally { await server.close(); }
});

const darkThemeTokens = {
  "--honua-ui-bg": "#0b1d28",
  "--honua-ui-surface": "#132c39",
  "--honua-ui-fg": "#e7eef2",
  "--honua-ui-muted": "#a8bdc8",
  "--honua-ui-border": "#3b5866",
  "--honua-ui-accent": "#1d4ed8",
  "--honua-ui-accent-fg": "#ffffff",
};

async function featureTableTextContrast(table) {
  const colors = await table.evaluate((element) => {
    const hex = (color) =>
      `#${color
        .match(/\d+/g)
        .slice(0, 3)
        .map((channel) => Number(channel).toString(16).padStart(2, "0"))
        .join("")}`;
    const colorsOf = (cell) => {
      const style = getComputedStyle(cell);
      return { foreground: hex(style.color), background: hex(style.backgroundColor) };
    };
    return {
      header: colorsOf(element.shadowRoot.querySelector("th")),
      selectedCell: colorsOf(element.shadowRoot.querySelector('tr[aria-selected="true"] td')),
    };
  });
  return {
    header: contrast(colors.header.foreground, colors.header.background),
    selectedCell: contrast(colors.selectedCell.foreground, colors.selectedCell.background),
  };
}

test("feature table headers and selected rows stay readable in light and dark themes", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);

    const table = page.locator("honua-feature-table");
    await table.locator("tbody tr[data-feature-id='102']").focus();
    await page.keyboard.press("Enter");
    await expect(table.locator("tbody tr[aria-selected='true']")).toHaveCount(1);

    const light = await featureTableTextContrast(table);
    expect(light.header).toBeGreaterThanOrEqual(4.5);
    expect(light.selectedCell).toBeGreaterThanOrEqual(4.5);

    await table.evaluate((element, tokens) => {
      for (const [name, value] of Object.entries(tokens)) element.style.setProperty(name, value);
    }, darkThemeTokens);

    const dark = await featureTableTextContrast(table);
    expect(dark.header).toBeGreaterThanOrEqual(4.5);
    expect(dark.selectedCell).toBeGreaterThanOrEqual(4.5);
  } finally {
    await server.close();
  }
});
