import { expect, test } from "@playwright/test";

import { startWebComponentsFixtureServer } from "../fixtures/web-components-host/mock-server.mjs";

test.setTimeout(90_000);

const PARKS = JSON.stringify({
  type: "FeatureCollection",
  features: [
    { type: "Feature", geometry: { type: "Point", coordinates: [-157.85, 21.3] }, properties: { name: "Park A" } },
    { type: "Feature", geometry: { type: "Point", coordinates: [-157.84, 21.31] }, properties: { name: "Park B" } },
  ],
});

async function withFixture(page, run) {
  const server = await startWebComponentsFixtureServer();
  try {
    await page.goto(server.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);
    await run();
  } finally {
    await server.close();
  }
}

function recordNonGetRequests(page) {
  const requests = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") requests.push(request.url());
  });
  return requests;
}

async function mountAddData(page) {
  await page.evaluate(() => {
    const addData = document.createElement("honua-add-data");
    addData.id = "session-add-data";
    addData.setAttribute("for", "ops-map");
    document.body.append(addData);
  });
}

async function chooseFile(page, name, text) {
  await page
    .locator("#session-add-data input[type=file]")
    .setInputFiles({ name, mimeType: "application/geo+json", buffer: Buffer.from(text) });
}

/** Whether the session layer's circle layer is on the real map, and its visibility. */
function circleLayerState(page, layerId) {
  return page.evaluate((id) => {
    const map = document.querySelector("honua-map").map;
    const drawn = Boolean(map.getSource(id) && map.getLayer(`${id}:circle`));
    return { drawn, visibility: drawn ? map.getLayoutProperty(`${id}:circle`, "visibility") : undefined };
  }, layerId);
}

test("add data draws a chosen GeoJSON file on the real map and lists it in the layer list", async ({ page }) => {
  await withFixture(page, async () => {
    const uploads = recordNonGetRequests(page);
    await mountAddData(page);
    await chooseFile(page, "parks.geojson", PARKS);
    await expect(page.locator("#session-add-data [part=status]")).toHaveText(
      "Added parks.geojson (2 features) for this session.",
    );
    const layerId = await page.evaluate(() => document.querySelector("#session-add-data").layers[0].id);
    await expect
      .poll(async () => (await circleLayerState(page, layerId)).drawn)
      .toBe(true);
    await expect(page.locator("honua-layer-list").getByText("parks.geojson")).toBeVisible();
    expect(uploads).toEqual([]);
  });
});

test("add data follows the layer list checkbox and reports a malformed file", async ({ page }) => {
  await withFixture(page, async () => {
    const uploads = recordNonGetRequests(page);
    await mountAddData(page);
    await chooseFile(page, "parks.geojson", PARKS);
    await expect(page.locator("#session-add-data [part=status]")).toHaveText(/^Added parks\.geojson/);
    const layerId = await page.evaluate(() => document.querySelector("#session-add-data").layers[0].id);
    await page.locator("honua-layer-list").getByRole("checkbox", { name: /parks\.geojson/ }).click();
    await expect
      .poll(async () => (await circleLayerState(page, layerId)).visibility)
      .toBe("none");
    await chooseFile(page, "broken.geojson", "{");
    await expect(page.locator("#session-add-data [role=alert]")).toHaveText('"broken.geojson" is not valid JSON.');
    expect(uploads).toEqual([]);
  });
});

async function mountNearby(page) {
  await page.evaluate(() => {
    const nearby = document.createElement("honua-nearby");
    nearby.id = "session-nearby";
    const features = [
      { attributes: { name: "Far Park" }, geometry: { x: -157.84, y: 21.306 } },
      { attributes: { name: "Near Park" }, geometry: { x: -157.857, y: 21.306 } },
    ];
    nearby.layers = [
      { id: "parks", title: "Parks", titleField: "name", source: { query: async () => ({ exceededTransferLimit: false, features }) } },
    ];
    document.body.append(nearby);
    const candidate = { longitude: -157.858, latitude: 21.306 };
    document.dispatchEvent(new CustomEvent("honua-geocode-select", { detail: { candidate } }));
  });
}

function nextNearbySelection(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const nearby = document.querySelector("#session-nearby");
        nearby.addEventListener("honua-nearby-select", (event) => resolve(event.detail.result.title), { once: true });
      }),
  );
}

test("nearby lists the closest features from a search selection and selects one from the keyboard", async ({
  page,
}) => {
  await withFixture(page, async () => {
    await mountNearby(page);
    const results = page.locator("#session-nearby button[part=result]");
    await expect(results).toHaveText(["Near Park · 104 m", "Far Park · 1.9 km"]);
    await expect(page.locator("#session-nearby [part=status]")).toHaveText(
      "Straight-line distances; no routing provider is configured.",
    );
    const selected = nextNearbySelection(page);
    await results.first().focus();
    await page.keyboard.press("Enter");
    expect(await selected).toBe("Near Park");
  });
});

test("indicator renders a bound aggregate statistic", async ({ page }) => {
  await withFixture(page, async () => {
    await page.evaluate(() => {
      const indicator = document.createElement("honua-indicator");
      indicator.id = "session-indicator";
      indicator.statistic = {
        status: "ready",
        artifact: { kind: "aggregate", title: "Parks in view", measure: {}, marks: [{ value: 1204 }] },
        subscribe: () => () => undefined,
      };
      document.body.append(indicator);
    });
    await expect(page.locator("#session-indicator [part=value]")).toHaveText("1,204");
    await expect(page.locator("#session-indicator section")).toHaveAttribute("aria-label", "Parks in view");
  });
});
