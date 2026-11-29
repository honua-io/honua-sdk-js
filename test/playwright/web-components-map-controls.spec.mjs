import { expect, test } from "@playwright/test";

import { startWebComponentsFixtureServer } from "../fixtures/web-components-host/mock-server.mjs";

test.setTimeout(90_000);

const DAY = 24 * 60 * 60 * 1000;
const HONOLULU = { longitude: -157.86, latitude: 21.3 };
const SLIDER = "honua-time-slider#incident-time";

let server;

test.beforeAll(async () => {
  server = await startWebComponentsFixtureServer();
});

test.afterAll(async () => {
  await server?.close();
});

async function openFixture(page) {
  await page.goto(server.url);
  await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);
}

/** Seven two-day bins over the fixture's fourteen-day extent, counting 1..7. */
async function addPresetsAndHistogram(page) {
  await page.evaluate(
    ({ selector, dayMs }) => {
      const slider = document.querySelector(selector);
      const start = slider.extent.start;
      slider.setAttribute("window-presets", "1d,2d,all");
      slider.histogram = Array.from({ length: 7 }, (_, index) => ({
        start: start + index * 2 * dayMs,
        end: start + (index + 1) * 2 * dayMs,
        count: index + 1,
      }));
    },
    { selector: SLIDER, dayMs: DAY },
  );
  return page.locator(SLIDER);
}

test("time slider draws the histogram and describes the counts the window covers", async ({ page }) => {
  await openFixture(page);
  const host = await addPresetsAndHistogram(page);
  await expect(host.locator("[data-time-preset]")).toHaveValue(String(2 * DAY));
  await expect(host.locator(".histogram-bar")).toHaveCount(7);
  await expect(host.locator(".histogram-bar[data-in-window]")).toHaveCount(1);
  await expect(host.locator("[data-time-slider]")).toHaveAttribute(
    "aria-describedby",
    "honua-time-slider-histogram-summary",
  );
  await expect(host.locator("[data-time-histogram-summary]")).toHaveText(
    "1 of 28 features in the periods this window overlaps",
  );
});

test("time slider all preset disables movement until a fixed preset returns", async ({ page }) => {
  await openFixture(page);
  const host = await addPresetsAndHistogram(page);
  const scrubber = host.locator("[data-time-slider]");
  const preset = host.locator("[data-time-preset]");
  await preset.focus();
  await preset.selectOption("all");
  await expect(scrubber).toHaveAttribute("aria-disabled", "true");
  await expect(host.locator("[data-time-toggle]")).toBeDisabled();
  await expect(host.locator(".histogram-bar[data-in-window]")).toHaveCount(7);

  await preset.selectOption(String(DAY));
  await expect(scrubber).toHaveAttribute("aria-disabled", "false");
  await scrubber.focus();
  await scrubber.press("End");
  await expect(scrubber).toHaveAttribute("aria-valuenow", String(await scrubber.getAttribute("aria-valuemax")));
  const presetEvents = await page.evaluate(() =>
    (window.__HONUA_WEB_COMPONENTS_DEMO__?.events ?? []).filter((entry) => entry.startsWith("time:preset:")),
  );
  expect(presetEvents.length).toBeGreaterThanOrEqual(2);
});

/** Binds the fixture's controller to a fresh autoplay slider and reports whether it started. */
async function autoplayOutcome(page) {
  return page.evaluate((selector) => {
    const bound = document.querySelector(selector).playback;
    bound.pause();
    const extra = document.createElement("honua-time-slider");
    extra.setAttribute("autoplay", "");
    let suppressed = false;
    extra.addEventListener("honua-time-playback-change", (event) => {
      if (event.detail.autoplaySuppressed) suppressed = true;
    });
    document.body.append(extra);
    extra.playback = bound;
    const outcome = { playing: bound.playing, suppressed };
    bound.pause();
    extra.remove();
    return outcome;
  }, SLIDER);
}

test("time slider autoplay is declined under emulated reduced motion", async ({ page }) => {
  await openFixture(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await autoplayOutcome(page)).toEqual({ playing: false, suppressed: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await autoplayOutcome(page)).toEqual({ playing: true, suppressed: false });
});

async function addLocateControl(page, id, attributes) {
  await page.evaluate(
    ({ elementId, names }) => {
      const locate = document.createElement("honua-locate-control");
      locate.id = elementId;
      locate.setAttribute("for", "ops-map");
      for (const name of names) locate.setAttribute(name, "");
      window.__LOCATE_FIXES__ = [];
      locate.addEventListener("honua-locate-position", (event) => window.__LOCATE_FIXES__.push(event.detail));
      document.body.append(locate);
    },
    { elementId: id, names: attributes },
  );
  return page.locator(`#${id}`);
}

async function locateLayerTypes(page) {
  return page.evaluate(() =>
    document
      .querySelector("honua-map")
      .map.getStyle()
      .layers.filter((layer) => layer.id.startsWith("honua-locate-position-"))
      .map((layer) => layer.type),
  );
}

async function startTracking(page, context) {
  await context.grantPermissions(["geolocation"], { origin: server.url });
  await context.setGeolocation({ ...HONOLULU, accuracy: 40 });
  await openFixture(page);
  const locate = await addLocateControl(page, "tracking-locate", ["track", "show-position"]);
  await locate.getByRole("button", { name: "Track location" }).press("Enter");
  await expect.poll(async () => page.evaluate(() => window.__LOCATE_FIXES__.length)).toBeGreaterThanOrEqual(1);
  return locate;
}

test("locate control tracks a mocked position with a marker and an accuracy ring", async ({ page, context }) => {
  const locate = await startTracking(page, context);
  const first = await page.evaluate(() => window.__LOCATE_FIXES__[0]);
  expect(first).toMatchObject({ tracking: true, position: { ...HONOLULU, accuracy: 40 } });
  await expect(locate.getByRole("button", { name: "Stop tracking" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => locateLayerTypes(page)).toEqual(["fill", "line", "circle"]);
});

test("locate control follows a moved position and ranks features from it", async ({ page, context }) => {
  const locate = await startTracking(page, context);
  await context.setGeolocation({ longitude: -157.85, latitude: 21.31, accuracy: 15 });
  await expect.poll(async () => locate.evaluate((element) => element.position?.longitude)).toBe(-157.85);
  const ranked = await locate.evaluate((element) =>
    element
      .sortByDistance([
        { id: "far", geometry: { type: "Point", coordinates: [-157.7, 21.3] } },
        { id: "near", geometry: { type: "Point", coordinates: [-157.85, 21.31] } },
      ])
      .map((entry) => entry.feature.id),
  );
  expect(ranked).toEqual(["near", "far"]);
  await locate.getByRole("button", { name: "Stop tracking" }).click();
  await expect(locate.getByRole("button", { name: "Track location" })).toBeVisible();
});

test("locate control shows a denied status without geolocation permission", async ({ page, context }) => {
  await context.clearPermissions();
  await openFixture(page);
  const locate = await addLocateControl(page, "denied-locate", []);
  await locate.getByRole("button", { name: "Use location" }).click();
  await expect(locate.locator("section")).toHaveAttribute("data-locate-reason", "denied");
  await expect(locate.locator("[role='status']")).not.toHaveText("Requesting location.");
});
