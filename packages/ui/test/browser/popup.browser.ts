import type { MountOptions } from "@honua/sdk";
import type { HonuaMapElement } from "@honua/ui";
import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const PLACE = [10, 50] as const;
const MAP_SIZE = "width: 800px; height: 500px";
const VALUES = {
  image: `<img src="data:," onerror="globalThis.hasRunScript = true">`,
  script: "<script>globalThis.hasRunScript = true</script>",
  closing: `</dd></dl></div><b title='x'>bold</b>`,
  quotes: `"double" & 'single'`,
  entity: "&lt;i&gt; &amp;",
  comment: "<!-- not shown -->",
};
const MARKUP_NAME = "<u>name</u>";
const opened = openPageForEachTest();

/** Mount a map with the place in its middle. */
const mountPlace = (options: Partial<MountOptions>, properties: Record<string, string>) =>
  opened.page.evaluate(
    async ([style, place, mountOptions, values]) => {
      document.body.innerHTML = `<div id="map" style="${style}"></div>`;
      const geometry = { type: "Point" as const, coordinates: [...place] };
      const features = [{ type: "Feature" as const, id: 1, geometry, properties: values }];
      const client = honua.createHonua();
      const source = await client.open({ type: "memory", id: "places", features });
      const { map } = await client.mount("#map", { source, center: [...place], zoom: 6, ...mountOptions });
      await (map as unknown as MapLibreMap).once("idle");
    },
    [MAP_SIZE, PLACE, options, properties] as const,
  );

/** Show the place on a dashboard map and wait until it is drawn. */
async function showPlace(attributes: string, properties: Record<string, string>): Promise<void> {
  await opened.page.evaluate(
    ([html, place, values]) => {
      const geometry = { type: "Point" as const, coordinates: [...place] };
      const features = [{ type: "Feature" as const, id: 1, geometry, properties: values }];
      honua.registerHonuaSource("places", { id: "places", features });
      document.body.innerHTML = html;
    },
    [
      `<honua-exploration source="places"><honua-map style="display: block; ${MAP_SIZE}" center="${PLACE}" zoom="6" ${attributes}></honua-map></honua-exploration>`,
      PLACE,
      properties,
    ] as const,
  );
  await opened.page.waitForFunction(() => {
    const map = document.querySelector<HonuaMapElement>("honua-map")?.map as unknown as MapLibreMap | null;
    return map?.getSource("honua-primary") && map.loaded() && map.queryRenderedFeatures().length > 0;
  });
}

/** The popup as a reader sees it, and every element in it that could have come from a value. */
const readPopup = (selector: string) =>
  opened.page.locator(selector).evaluate((popup) => ({
    names: [...popup.querySelectorAll("dt")].map((name) => name.textContent),
    values: [...popup.querySelectorAll("dd")].map((value) => value.textContent),
    text: popup.textContent,
    fromValues: popup.querySelectorAll("img, script, b, i, u").length,
    hasRunScript: "hasRunScript" in globalThis,
  }));
const AS_TEXT = { fromValues: 0, hasRunScript: false };
const middleOfMap = { position: { x: 400, y: 250 } };

it("shows field names, values and the title of a mounted map's popup as plain text", async () => {
  const properties = { ...VALUES, [MARKUP_NAME]: "Harbor" };
  await mountPlace({ popup: { title: "{image} {closing}" } }, properties);
  await opened.page.locator("#map canvas").click(middleOfMap);
  const popup = await readPopup(".honua-popup");
  expect(popup).toMatchObject({ ...AS_TEXT, names: Object.keys(properties), values: Object.values(properties) });
  expect(popup.text).toContain(`${VALUES.image} ${VALUES.closing}`);
});

it("shows values as plain text in a popup template and in a tooltip", async () => {
  const template = Object.keys(VALUES)
    .map((name) => `{${name}}`)
    .join(" | ");
  const text = Object.values(VALUES).join(" | ");
  await mountPlace({ popup: template, tooltip: template }, VALUES);
  await opened.page.locator("#map canvas").hover(middleOfMap);
  expect(await readPopup(".honua-tooltip")).toMatchObject({ ...AS_TEXT, text });
  await opened.page.locator("#map canvas").click(middleOfMap);
  expect(await readPopup(".honua-popup")).toMatchObject({ ...AS_TEXT, text });
});

it("shows the values and the title of a dashboard map's popup as plain text", async () => {
  await showPlace(`popup-title="{image} {closing}" popup-fields="${Object.keys(VALUES)}"`, VALUES);
  await opened.page.locator("honua-map canvas").first().click(middleOfMap);
  await expect.poll(() => opened.page.locator(".honua-map-popup").isVisible()).toBe(true);
  const popup = await readPopup(".honua-map-popup");
  expect(popup).toMatchObject({ ...AS_TEXT, values: Object.values(VALUES) });
  expect(popup.text).toContain(`${VALUES.image} ${VALUES.closing}`);
});
