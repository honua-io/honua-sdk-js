import type { MountOptions, MountedMap } from "@honua/sdk";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { Feature } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const opened = openPageForEachTest();
const MAP_STYLE = "display: block; width: 900px; height: 500px";

declare global {
  var shownMap: MapLibreMap;
  var shownMount: MountedMap;
  var reported: string[];
}

async function mountFeatures(features: readonly Feature[], options: Partial<MountOptions>): Promise<void> {
  await opened.page.evaluate(
    async ([style, rows, mountOptions]) => {
      document.body.innerHTML = `<div id="map" style="${style}"></div>`;
      const client = honua.createHonua();
      const source = await client.open({ id: "places", features: rows });
      const view = { source, center: [0, 0] as const, zoom: 4, basemap: "none" };
      const mounted = await client.mount("#map", { ...view, ...mountOptions });
      Object.assign(globalThis, { shownMount: mounted, shownMap: mounted.map, reported: [] });
      for (const topic of ["feature.selected", "feature.hovered"] as const)
        mounted.on(topic, ({ data }) => void reported.push(`${topic} ${data.feature?.id ?? "nothing"}`));
    },
    [MAP_STYLE, features, options] as const,
  );
  await untilDrawn();
}

const untilDrawn = () =>
  opened.page.evaluate(async () => {
    await new Promise<void>((done) => void shownMap.once("idle", () => done()).triggerRepaint());
  });

/** The right edge of the area is 0.3 pixels right of a whole one, so that a click there is on its fill and its outline. */
const RIGHT_EDGE = (114.3 * 360) / 8192;
const AREA: Feature = {
  type: "Feature",
  id: "park",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-5, -5],
        [RIGHT_EDGE, -5],
        [RIGHT_EDGE, 5],
        [-5, 5],
        [-5, -5],
      ],
    ],
  },
  properties: { size: 4 },
};

async function pointOnPage(lng: number, lat: number): Promise<[number, number]> {
  const at = await opened.page.evaluate((position) => shownMap.project(position), [lng, lat] as [number, number]);
  const box = (await opened.page.locator("#map").boundingBox())!;
  return [box.x + at.x, box.y + at.y];
}

describe("a mounted map", () => {
  it("reports a click on the edge of an area once", async () => {
    await mountFeatures([AREA], {});
    const [edge, middle] = await pointOnPage(RIGHT_EDGE, 0);
    await opened.page.mouse.click(Math.floor(edge), middle);
    await expect
      .poll(() => opened.page.evaluate(() => reported.filter((one) => one.startsWith("feature.selected"))))
      .toEqual(["feature.selected park"]);
  });

  it("reports the feature under the pointer without a tooltip", async () => {
    await mountFeatures([AREA], {});
    await opened.page.mouse.move(...(await pointOnPage(0, 0)));
    await expect.poll(() => opened.page.evaluate(() => reported.at(-1))).toBe("feature.hovered park");
    await opened.page.mouse.move(...(await pointOnPage(15, 0)));
    await expect.poll(() => opened.page.evaluate(() => reported.at(-1))).toBe("feature.hovered nothing");
  });
});

/** Groups of points with these sizes, 10 degrees apart. The points of a group lie half a degree apart or less. */
const groupsOf = (sizes: readonly number[]): Feature[] =>
  sizes.flatMap((size, group) =>
    Array.from({ length: size }, (_, index) => ({
      type: "Feature" as const,
      id: `${group}-${index}`,
      geometry: { type: "Point" as const, coordinates: [group * 10 - 10, (index / size) * 0.5] },
      properties: {},
    })),
  );

/** The size and the color of each cluster that the map draws, the smallest first. */
const drawnClusters = () =>
  opened.page.evaluate(() => {
    const hex = (part: number) =>
      Math.round(part * 255)
        .toString(16)
        .padStart(2, "0");
    const clusters = shownMap.queryRenderedFeatures().flatMap(({ properties, layer }) => {
      const color = (layer.paint as Record<string, any> | undefined)?.["circle-color"];
      return color && properties.point_count
        ? [[properties.point_count as number, `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`] as const]
        : [];
    });
    return clusters.sort(([left], [right]) => left - right);
  });
const drawnSizes = async () => (await drawnClusters()).map(([size]) => size);

/** Wide enough for the two groups on the left and the right of a third one. */
const WIDE_RADIUS = 400;

it("clusters follow a new radius on a mounted map", async () => {
  await mountFeatures(groupsOf([5, 6]), { visualization: { kind: "cluster", radius: 40 } });
  await expect.poll(drawnSizes).toEqual([5, 6]);
  await opened.page.evaluate((radius) => shownMount.setVisualization({ kind: "cluster", radius }), WIDE_RADIUS);
  await expect.poll(drawnSizes).toEqual([11]);
});

async function showClusters(sizes: readonly number[]): Promise<void> {
  await opened.page.evaluate(
    ([style, features]) => {
      honua.registerHonuaSource("places", { id: "places", features });
      document.body.innerHTML = `<honua-exploration source="places">
          <honua-map basemap="none" center="0,0" zoom="4" preset="cluster" style="${style}"></honua-map>
          <honua-legend></honua-legend></honua-exploration>`;
    },
    [MAP_STYLE, groupsOf(sizes)] as const,
  );
  await opened.page.waitForFunction(() => {
    const element = document.querySelector<Omit<HonuaMapElement, "map"> & { map?: MapLibreMap }>("honua-map");
    Object.assign(globalThis, { shownMap: element?.map });
    return element?.map?.getSource("honua-primary") && element.map.loaded();
  });
}

it("clusters follow a new radius on a dashboard", async () => {
  await showClusters([5, 6]);
  await expect.poll(drawnSizes).toEqual([5, 6]);
  await opened.page.locator("honua-exploration").evaluate((element, radius) => {
    (element as HonuaExplorationElement).context.setVisualization({ kind: "cluster", radius });
  }, WIDE_RADIUS);
  await expect.poll(drawnSizes).toEqual([11]);
});

it("clusters have the colors that the legend gives their sizes", async () => {
  await showClusters([20, 60, 120]);
  await expect.poll(drawnSizes).toEqual([20, 60, 120]);
  const legend = await opened.page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d")!;
    return [...document.querySelectorAll("honua-legend .honua-legend-prop-stop")].map((entry) => {
      canvas.fillStyle = getComputedStyle(entry.querySelector(".honua-prop-dot")!).backgroundColor;
      return [entry.textContent, canvas.fillStyle];
    });
  });
  expect(legend.map(([label]) => label)).toEqual(["< 25", "25 – 99", "100+"]);
  expect((await drawnClusters()).map(([, color]) => color)).toEqual(legend.map(([, color]) => color));
});
