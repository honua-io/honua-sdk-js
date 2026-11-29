// @vitest-environment jsdom

import { beforeEach, expect, it } from "vitest";

import {
  type HonuaNearbyChangeDetail,
  type HonuaNearbyElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { ORIGIN, PARCELS, SCHOOLS, featureSource, flush, routing } from "./helpers/nearby-fixtures.js";

const MATRIX_DOWN = new Error("matrix service unavailable");

beforeEach(() => {
  document.body.replaceChildren();
  defineHonuaWebComponents();
});

function mountRankedByTravelTime(provider: ReturnType<typeof routing>) {
  const element = document.createElement("honua-nearby") as HonuaNearbyElement;
  element.layers = [
    { id: "schools", title: "Schools", source: featureSource(SCHOOLS), titleField: "name", searchRadiusMeters: 40_000 },
    { id: "parcels", title: "Parcels", source: featureSource(PARCELS), titleField: "parcel" },
  ];
  element.routing = provider;
  element.setAttribute("rank-by", "travel-time");
  const changes: HonuaNearbyChangeDetail[] = [];
  element.addEventListener("honua-nearby-change", (event) => changes.push(event.detail));
  document.body.append(element);
  return { element, changes };
}

function layerText(element: HTMLElement, part: string): (string | null)[] {
  return [...(element.shadowRoot?.querySelectorAll(`[part=${part}]`) ?? [])].map((node) => node.textContent);
}

function measures(detail: HonuaNearbyChangeDetail | undefined) {
  return detail?.layers.map(({ layerId, rankedBy, travelTimeError }) => ({ layerId, rankedBy, travelTimeError }));
}

it("<honua-nearby>: ranks every layer by straight-line distance when the travel matrix fails and says so", async () => {
  const provider = routing(["route", "matrix"]);
  provider.matrix.mockRejectedValue(MATRIX_DOWN);
  const { element, changes } = mountRankedByTravelTime(provider);
  element.origin = ORIGIN;
  await flush();
  expect(measures(changes.at(-1))).toEqual([
    { layerId: "schools", rankedBy: "distance", travelTimeError: MATRIX_DOWN },
    { layerId: "parcels", rankedBy: "distance", travelTimeError: MATRIX_DOWN },
  ]);
  expect(element.results[0]?.results.map((result) => result.title)).toEqual([
    "Near School",
    "Far School",
    "Out Of Range",
  ]);
  expect(layerText(element, "layer-fallback")).toEqual([
    "Travel times for Schools are unavailable, so it is ranked by straight-line distance.",
    "Travel times for Parcels are unavailable, so it is ranked by straight-line distance.",
  ]);
  expect(element.shadowRoot?.querySelector("[part=status]")?.textContent).toBe(
    "Ranked by straight-line distance; times are travel time.",
  );
  expect(element.shadowRoot?.querySelector("[part=layer-error]")).toBeNull();
});

it("<honua-nearby>: keeps travel-time ranking for the layers whose matrix request succeeded", async () => {
  const provider = routing(["route", "matrix"]);
  const answer = provider.matrix.getMockImplementation() as (request: unknown) => Promise<unknown>;
  provider.matrix.mockImplementation(async (request: { destinations: readonly unknown[] }) => {
    if (request.destinations.length === PARCELS.length) throw MATRIX_DOWN;
    return answer(request);
  });
  const { element, changes } = mountRankedByTravelTime(provider);
  element.origin = ORIGIN;
  await flush();
  expect(measures(changes.at(-1))).toEqual([
    { layerId: "schools", rankedBy: "travel-time", travelTimeError: undefined },
    { layerId: "parcels", rankedBy: "distance", travelTimeError: MATRIX_DOWN },
  ]);
  expect(element.results[0]?.results[0]?.title).toBe("Far School");
  expect(layerText(element, "layer-fallback")).toEqual([
    "Travel times for Parcels are unavailable, so it is ranked by straight-line distance.",
  ]);
  expect(element.shadowRoot?.querySelector("[part=status]")?.textContent).toBe(
    "Ranked by travel time; distances are straight-line.",
  );
});

it("<honua-nearby>: asks the matrix again on the next search and returns to travel-time ranking", async () => {
  const provider = routing(["route", "matrix"]);
  provider.matrix.mockRejectedValueOnce(MATRIX_DOWN).mockRejectedValueOnce(MATRIX_DOWN);
  const { element, changes } = mountRankedByTravelTime(provider);
  element.origin = ORIGIN;
  await flush();
  expect(measures(changes.at(-1))?.map((layer) => layer.rankedBy)).toEqual(["distance", "distance"]);
  element.origin = [ORIGIN[0], ORIGIN[1]];
  await flush();
  expect(provider.matrix).toHaveBeenCalledTimes(4);
  expect(measures(changes.at(-1))).toEqual([
    { layerId: "schools", rankedBy: "travel-time", travelTimeError: undefined },
    { layerId: "parcels", rankedBy: "travel-time", travelTimeError: undefined },
  ]);
  expect(layerText(element, "layer-fallback")).toEqual([]);
});

it("<honua-nearby>: still says it fell back when the matrix request rejects without a reason", async () => {
  const provider = routing(["route", "matrix"]);
  provider.matrix.mockImplementation(() => Promise.reject(undefined));
  const { element, changes } = mountRankedByTravelTime(provider);
  element.origin = ORIGIN;
  await flush();
  expect(changes.at(-1)?.layers.every((layer) => layer.travelTimeError instanceof Error)).toBe(true);
  expect(layerText(element, "layer-fallback")).toHaveLength(2);
});
