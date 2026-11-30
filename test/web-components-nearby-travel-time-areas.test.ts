// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";

import { connectHonuaRoutingProvider } from "../src/routing/index.js";
import {
  type HonuaNearbyChangeDetail,
  type HonuaNearbyElement,
  type HonuaNearbyMessages,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import {
  BUSY,
  HONUA_BASE_URL,
  NOT_ENTITLED,
  NO_NETWORK,
  type RecordedResponse,
  areaPolygon,
  honuaRoutingFetch,
} from "./helpers/honua-routing-fixtures.js";
import { ORIGIN, SCHOOLS, featureSource, flush } from "./helpers/nearby-fixtures.js";

beforeEach(() => {
  document.body.replaceChildren();
  defineHonuaWebComponents();
});

const DRIVE_TIME_AREAS = {
  travelMode: "driving",
  areas: [
    { minutes: 5, geometry: areaPolygon(ORIGIN[0], ORIGIN[1], 0.01) },
    { minutes: 10, geometry: areaPolygon(ORIGIN[0], ORIGIN[1], 0.02) },
  ],
};

async function searchWithHonuaRouting(
  response: RecordedResponse,
  { minutes = "5, 10", messages = {} }: { readonly minutes?: string; readonly messages?: HonuaNearbyMessages } = {},
) {
  const element = document.createElement("honua-nearby") as HonuaNearbyElement;
  element.messages = messages;
  const map = { addSource: vi.fn(), getSource: vi.fn(), addLayer: vi.fn(), getLayer: vi.fn(), removeLayer: vi.fn() };
  const changes: HonuaNearbyChangeDetail[] = [];
  element.addEventListener("honua-nearby-change", (event) => changes.push(event.detail));
  element.layers = [{ id: "schools", title: "Schools", source: featureSource(SCHOOLS), titleField: "name" }];
  element.map = map;
  element.setAttribute("isochrone-minutes", minutes);
  document.body.append(element);
  element.routing = await connectHonuaRoutingProvider({
    baseUrl: HONUA_BASE_URL,
    fetchFn: honuaRoutingFetch(response),
  });
  element.origin = ORIGIN;
  await flush();
  await flush();
  const line = element.shadowRoot?.querySelector("[part=travel-time-areas]")?.textContent ?? undefined;
  return { element, map, detail: changes.at(-1), line };
}

it("<honua-nearby>: draws the server's drive-time areas end to end", async () => {
  const { map, detail, line } = await searchWithHonuaRouting({ body: DRIVE_TIME_AREAS });
  expect(detail?.isochrones?.map((contour) => contour.minutes)).toEqual([5, 10]);
  expect(line).toBeUndefined();
  const [, source] = map.addSource.mock.calls.find(([id]) => /-isochrone$/.test(String(id))) ?? [];
  expect(source).toMatchObject({
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: DRIVE_TIME_AREAS.areas.map((area) => ({
        properties: { minutes: area.minutes },
        geometry: area.geometry,
      })),
    },
  });
});

it("<honua-nearby>: words an area with nothing reachable and draws only the others", async () => {
  const body = { travelMode: "driving", areas: [{ minutes: 1, geometry: null }, DRIVE_TIME_AREAS.areas[1]] };
  const { detail, line } = await searchWithHonuaRouting({ body }, { minutes: "1, 10" });
  expect(detail?.isochroneUnreachable).toEqual([1]);
  expect(detail?.isochrones?.map((contour) => contour.minutes)).toEqual([10]);
  expect(line).toBe("Too little of the road network is reachable within 1 min to draw an area.");
});

it.each([
  {
    response: NOT_ENTITLED,
    status: "not-entitled",
    words: "This server's license does not include travel-time areas.",
  },
  {
    response: NO_NETWORK,
    status: "no-network",
    words: "This server has no road network to compute travel-time areas.",
  },
  { response: BUSY, status: "busy", words: "The routing service is busy; try again in 1 second." },
])("<honua-nearby>: answers a $response.status with its own words", async ({ response, status, words }) => {
  const { element, detail, line } = await searchWithHonuaRouting(response);
  expect(detail?.status).toBe("ready");
  expect(detail?.isochroneUnavailable?.status).toBe(status);
  expect(detail?.isochrones).toBeUndefined();
  expect(line).toBe(words);
  expect(element.shadowRoot?.querySelector("[role=alert]")).toBeNull();
});

it("<honua-nearby>: states the server's bound when a request exceeds it", async () => {
  const { detail, line } = await searchWithHonuaRouting({ body: DRIVE_TIME_AREAS }, { minutes: "90" });
  expect(detail?.isochroneError).toBeInstanceOf(RangeError);
  expect(line).toBe("This server's largest travel-time area is 60 minutes; 90 minutes was asked for.");
});

it("<honua-nearby>: caller messages replace each outcome's words", async () => {
  const messages: HonuaNearbyMessages = { travelTimeAreasBusy: (seconds) => `Busy, retry in ${seconds}s` };
  expect((await searchWithHonuaRouting(BUSY, { messages })).line).toBe("Busy, retry in 1s");
});
