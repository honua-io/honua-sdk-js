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

async function openFixture(page, server) {
  await page.goto(server.url);
  await expect.poll(async () => page.evaluate(() => window.__HONUA_WEB_COMPONENTS_DEMO__?.ready === true)).toBe(true);
}

test("add data draws a chosen GeoJSON file on the real map and lists it in the layer list", async ({ page }) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await openFixture(page, server);
    const uploads = [];
    page.on("request", (request) => {
      if (request.method() !== "GET") uploads.push(request.url());
    });
    await page.evaluate(() => {
      const addData = document.createElement("honua-add-data");
      addData.id = "session-add-data";
      addData.setAttribute("for", "ops-map");
      document.body.append(addData);
    });

    await page
      .locator("#session-add-data input[type=file]")
      .setInputFiles({ name: "parks.geojson", mimeType: "application/geo+json", buffer: Buffer.from(PARKS) });
    await expect(page.locator("#session-add-data [part=status]")).toHaveText(
      "Added parks.geojson (2 features) for this session.",
    );
    const layerId = await page.evaluate(() => document.querySelector("#session-add-data").layers[0].id);
    await expect
      .poll(async () =>
        page.evaluate((id) => {
          const map = document.querySelector("honua-map").map;
          return Boolean(map.getSource(id) && map.getLayer(`${id}:circle`));
        }, layerId),
      )
      .toBe(true);
    await expect(page.locator("honua-layer-list").getByText("parks.geojson")).toBeVisible();

    await page.locator("honua-layer-list").getByRole("checkbox", { name: /parks\.geojson/ }).click();
    await expect
      .poll(async () =>
        page.evaluate(
          (id) => document.querySelector("honua-map").map.getLayoutProperty(`${id}:circle`, "visibility"),
          layerId,
        ),
      )
      .toBe("none");

    await page.locator("#session-add-data input[type=file]").setInputFiles({
      name: "broken.geojson",
      mimeType: "application/geo+json",
      buffer: Buffer.from("{"),
    });
    await expect(page.locator("#session-add-data [role=alert]")).toHaveText('"broken.geojson" is not valid JSON.');
    expect(uploads).toEqual([]);
  } finally {
    await server.close();
  }
});

test("nearby lists the closest features from a search selection and an indicator shows a statistic", async ({
  page,
}) => {
  const server = await startWebComponentsFixtureServer();
  try {
    await openFixture(page, server);
    await page.evaluate(() => {
      const nearby = document.createElement("honua-nearby");
      nearby.id = "session-nearby";
      nearby.layers = [
        {
          id: "parks",
          title: "Parks",
          titleField: "name",
          source: {
            query: async () => ({
              exceededTransferLimit: false,
              features: [
                { attributes: { name: "Far Park" }, geometry: { x: -157.84, y: 21.306 } },
                { attributes: { name: "Near Park" }, geometry: { x: -157.857, y: 21.306 } },
              ],
            }),
          },
        },
      ];
      document.body.append(nearby);
      document.dispatchEvent(
        new CustomEvent("honua-geocode-select", { detail: { candidate: { longitude: -157.858, latitude: 21.306 } } }),
      );

      const listeners = new Set();
      const indicator = document.createElement("honua-indicator");
      indicator.id = "session-indicator";
      indicator.statistic = {
        status: "ready",
        artifact: { kind: "aggregate", title: "Parks in view", measure: {}, marks: [{ value: 1204 }] },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      document.body.append(indicator);
    });

    const results = page.locator("#session-nearby button[part=result]");
    await expect(results).toHaveText(["Near Park · 104 m", "Far Park · 1.9 km"]);
    await expect(page.locator("#session-nearby [part=status]")).toHaveText(
      "Straight-line distances; no routing provider is configured.",
    );
    const selected = page.evaluate(
      () =>
        new Promise((resolve) => {
          document
            .querySelector("#session-nearby")
            .addEventListener("honua-nearby-select", (event) => resolve(event.detail.result.title), { once: true });
        }),
    );
    await results.first().focus();
    await page.keyboard.press("Enter");
    expect(await selected).toBe("Near Park");

    await expect(page.locator("#session-indicator [part=value]")).toHaveText("1,204");
    await expect(page.locator("#session-indicator section")).toHaveAttribute("aria-label", "Parks in view");
  } finally {
    await server.close();
  }
});
