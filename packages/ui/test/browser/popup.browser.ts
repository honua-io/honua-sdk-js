import type { MountOptions, MountedMap } from "@honua/sdk";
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

declare global {
  /** The map of the page that a test looks at. */
  var mounted: MountedMap;
}

/** Mount a map with the place in its middle. */
const mountPlace = (options: Partial<MountOptions>, properties: Record<string, string>) =>
  opened.page.evaluate(
    async ([style, place, mountOptions, values]) => {
      document.body.innerHTML = `<div id="map" style="${style}"></div>`;
      const geometry = { type: "Point" as const, coordinates: [...place] };
      const features = [{ type: "Feature" as const, id: 1, geometry, properties: values }];
      const client = honua.createHonua();
      const source = await client.open({ type: "memory", id: "places", features });
      const mounted = await client.mount("#map", { source, center: [...place], zoom: 6, ...mountOptions });
      Object.assign(globalThis, { mounted });
      await (mounted.map as unknown as MapLibreMap).once("idle");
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

it("keeps the popup of a mounted map open while its feature is clicked, and closes it beside the feature", async () => {
  await mountPlace({ popup: { title: "{name}" } }, { name: "Harbor" });
  const canvas = opened.page.locator("#map canvas");
  const popups = opened.page.locator(".honua-popup-title");
  for (let click = 1; click <= 4; click += 1) {
    await canvas.click(middleOfMap);
    expect(await popups.allTextContents(), `after click ${click}`).toEqual(["Harbor"]);
  }
  await canvas.click({ position: { x: 40, y: 40 } });
  expect(await popups.count()).toBe(0);
});

it("shows one popup when features of two sources are clicked in turn", async () => {
  await mountPlace({ popup: { title: "{name}" } }, { name: "Harbor" });
  await opened.page.evaluate(async () => {
    const geometry = { type: "Point" as const, coordinates: [12, 50] };
    const features = [{ type: "Feature" as const, id: 1, geometry, properties: { name: "Mill" } }];
    const source = await honua.createHonua().open({ type: "memory", id: "mills", features });
    await mounted.addLayer(source, { popup: { title: "{name}" } });
    await (mounted.map as unknown as MapLibreMap).once("idle");
  });
  const pixelsPerDegree = (512 * 2 ** 6) / 360;
  const besideMiddle = { position: { x: 400 + 2 * pixelsPerDegree, y: 250 } };
  const popups = opened.page.locator(".honua-popup-title");
  for (const [place, name] of [
    [middleOfMap, "Harbor"],
    [besideMiddle, "Mill"],
    [middleOfMap, "Harbor"],
  ] as const) {
    await opened.page.locator("#map canvas").click(place);
    expect(await popups.allTextContents()).toEqual([name]);
  }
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
