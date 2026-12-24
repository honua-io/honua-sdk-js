import type { MountOptions, MountedMap, SourceLocator } from "@honua/sdk";
import type { Feature, Point } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { ORIGIN, openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

type Id = string | number;
interface Report {
  readonly hovered: unknown;
  readonly selected: unknown;
  readonly popup: string;
  readonly tooltip: string;
}

const IDS: readonly Id[] = [
  "parcel-7",
  "12-A",
  "00123",
  "9007199254740993",
  "550e8400-e29b-41d4-a716-446655440000",
  "-7",
  "",
  -1,
  1.5,
  2 ** 40,
  0,
  5,
];
const WHOLE_NUMBERS = IDS.map((_, index) => 101 + index);
const nameAt = (index: number) => `Place ${index}`;
const pointAt = (index: number): Point => ({ type: "Point", coordinates: [index - 6, 20] });
const collection = (ids: readonly Id[]) => ({
  type: "FeatureCollection" as const,
  features: ids.map(
    (id, index): Feature => ({
      type: "Feature",
      id,
      geometry: pointAt(index),
      properties: { name: nameAt(index), size: index },
    }),
  ),
});

const GEOSERVICES_LAYER = {
  objectIdField: "OBJECTID",
  capabilities: "Query",
  geometryType: "esriGeometryPoint",
  extent: { xmin: -6, ymin: 20, xmax: 5, ymax: 20, spatialReference: { wkid: 4326 } },
  fields: [
    { name: "OBJECTID", type: "esriFieldTypeOID" },
    { name: "name", type: "esriFieldTypeString" },
    { name: "size", type: "esriFieldTypeInteger" },
  ],
};
function answerGeoServices(address: URL) {
  if (!address.pathname.endsWith("/query")) return GEOSERVICES_LAYER;
  if (address.searchParams.get("returnCountOnly") === "true") return { count: WHOLE_NUMBERS.length };
  const features = WHOLE_NUMBERS.map((OBJECTID, index) => {
    const [x, y] = pointAt(index).coordinates;
    return { attributes: { OBJECTID, name: nameAt(index), size: index }, geometry: { x, y } };
  });
  return { ...GEOSERVICES_LAYER, objectIdFieldName: "OBJECTID", features };
}
const answerOData = () => ({
  value: WHOLE_NUMBERS.map((ObjectId, index) => ({
    LayerId: 1,
    ObjectId,
    name: nameAt(index),
    size: index,
    Geometry: pointAt(index),
  })),
});

interface ServedSource {
  readonly locator: SourceLocator;
  readonly ids: readonly Id[];
  readonly answer: (address: URL) => unknown;
}
const at = (path: string, protocol: string) => ({ url: `${ORIGIN}/${path}`, protocol }) as SourceLocator;
const WFS_IDS = WHOLE_NUMBERS.map((id) => `parcels.${id}`);
const NUMERIC_TEXT = WHOLE_NUMBERS.map(String);
const SERVED: Readonly<Record<string, ServedSource>> = {
  "a GeoJSON file": { locator: at("places.geojson", "geojson"), ids: IDS, answer: () => collection(IDS) },
  "OGC API Features": { locator: at("collections/places/items", "ogc"), ids: IDS, answer: () => collection(IDS) },
  STAC: {
    locator: at("stac/collections/places/items", "stac"),
    ids: NUMERIC_TEXT,
    answer: () => collection(NUMERIC_TEXT),
  },
  WFS: { locator: at("wfs?typeName=parcels", "wfs"), ids: WFS_IDS, answer: () => collection(WFS_IDS) },
  OData: { locator: at("odata/Places", "odata"), ids: WHOLE_NUMBERS.map((id) => `1:${id}`), answer: answerOData },
  "GeoServices REST": {
    locator: at("rest/services/places/FeatureServer/0", "geoservices"),
    ids: WHOLE_NUMBERS,
    answer: answerGeoServices,
  },
};

const opened = openPageForEachTest();

declare global {
  var idMap: MountedMap;
  var reports: { hovered?: unknown; selected?: unknown };
}

/** Mount a map of the places, and keep what it reports about them. */
const mountPlaces = (source: SourceLocator, options: Partial<MountOptions> = {}) =>
  opened.page.evaluate(
    async ([locator, mountOptions]) => {
      document.body.innerHTML = '<div id="map" style="width: 900px; height: 500px"></div>';
      const client = honua.createHonua();
      globalThis.reports = {};
      globalThis.idMap = await client.mount("#map", {
        source: await client.open(locator),
        center: [-0.5, 20],
        zoom: 5,
        basemap: "none",
        popup: "{id}",
        tooltip: "{id}",
        ...mountOptions,
      });
      idMap.on("feature.hovered", ({ data }) => {
        if (data.feature) reports.hovered = data.feature.id;
      });
      idMap.on("feature.selected", ({ data }) => {
        reports.selected = data.feature?.id;
      });
    },
    [source, options] as const,
  );

/** Wait for the last frame, then return where the page shows the places. */
const placesOnScreen = () =>
  opened.page.evaluate(
    async (positions) => {
      const map = idMap.map as unknown as MapLibreMap;
      await new Promise<void>((done) => void map.once("idle", () => done()).triggerRepaint());
      return positions.map((position) => map.project(position as [number, number])).map(({ x, y }) => ({ x, y }));
    },
    IDS.map((_, index) => pointAt(index).coordinates),
  );

async function reportsOfPlaces(): Promise<Report[]> {
  const { page } = opened;
  const reports: Report[] = [];
  for (const { x, y } of await placesOnScreen()) {
    await page.mouse.move(x, y + 100);
    await page.mouse.move(x, y);
    await page.waitForFunction(() => "hovered" in reports);
    const tooltip = await page.locator(".honua-tooltip").innerText();
    await page.mouse.click(x, y);
    await page.waitForFunction(() => "selected" in reports);
    const popup = await page.locator(".honua-popup").innerText();
    const { hovered, selected } = await page.evaluate(() => {
      const found = globalThis.reports;
      globalThis.reports = {};
      return found;
    });
    reports.push({ hovered, selected, popup, tooltip });
  }
  return reports;
}

const expectedReports = (ids: readonly Id[]): Report[] =>
  ids.map((id) => ({ hovered: id, selected: id, popup: String(id), tooltip: String(id) }));

const MEMORY = { type: "memory", id: "places", features: collection(IDS).features } as unknown as SourceLocator;

describe("the id that a mounted map reports is the id of the row", () => {
  it.each(Object.entries(SERVED))(
    "from %s",
    async (_name, { locator, ids, answer }) => {
      const { origin, pathname } = new URL(locator.url!);
      await opened.page.route(
        (url) => url.origin === origin && url.pathname.startsWith(pathname),
        (route) => route.fulfill({ json: answer(new URL(route.request().url())) }),
      );
      await mountPlaces(locator);
      expect(await reportsOfPlaces()).toEqual(expectedReports(ids));
    },
    60_000,
  );

  it("from rows in memory", async () => {
    await mountPlaces(MEMORY);
    expect(await reportsOfPlaces()).toEqual(expectedReports(IDS));
  }, 60_000);

  it("after a filter, other rows and another visualization", async () => {
    await mountPlaces(MEMORY);
    await opened.page.evaluate(
      async (rows) => {
        await idMap.setFilter(honua.filter.gte("size", 0));
        idMap.setFeatures(rows);
        idMap.setVisualization({ kind: "cluster", radius: 1 });
        idMap.setVisualization({ kind: "choropleth", field: "size" });
      },
      collection([...IDS].reverse()),
    );
    expect(await reportsOfPlaces()).toEqual(expectedReports([...IDS].reverse()));
  }, 60_000);
});

it("shows and reports only the properties that the row has", async () => {
  await mountPlaces(MEMORY, { popup: { title: "{name}" } });
  await opened.page.evaluate(() => {
    idMap.on("feature.selected", ({ data }) => Object.assign(globalThis, { properties: data.feature?.properties }));
  });
  const [{ x, y }] = await placesOnScreen();
  await opened.page.mouse.click(x, y);
  const popup = opened.page.locator(".honua-popup-fields dt");
  expect(await popup.allInnerTexts()).toEqual(["name", "size"]);
  const properties = await opened.page.evaluate(() => (globalThis as unknown as { properties: unknown }).properties);
  expect(properties).toEqual({ name: nameAt(0), size: 0 });
});
