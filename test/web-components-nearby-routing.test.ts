// @vitest-environment jsdom

import { beforeEach, expect, it } from "vitest";

import type { Result } from "../src/contract/types.js";
import {
  type HonuaNearbyChangeDetail,
  type HonuaNearbyElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { ORIGIN, SCHOOLS, featureSource, flush, routing } from "./helpers/nearby-fixtures.js";

beforeEach(() => {
  document.body.replaceChildren();
  defineHonuaWebComponents();
});

function mount(features: Result["features"] = SCHOOLS): HonuaNearbyElement {
  const element = document.createElement("honua-nearby");
  element.layers = [
    {
      id: "schools",
      title: "Schools",
      source: featureSource(features),
      titleField: "name",
      searchRadiusMeters: 40_000,
    },
  ];
  document.body.append(element);
  return element;
}

function resultLabels(element: HTMLElement): (string | null)[] {
  return [...(element.shadowRoot?.querySelectorAll("button[part=result]") ?? [])].map((button) => button.textContent);
}

it("<honua-nearby>: ranks by travel time with one matrix request, labels figures and marks no route", async () => {
  const element = mount();
  const provider = routing(["route", "matrix"]);
  element.routing = provider;
  element.setAttribute("rank-by", "travel-time");
  element.origin = ORIGIN;
  await flush();
  expect(provider.matrix).toHaveBeenCalledTimes(1);
  expect(provider.route).toHaveBeenCalledTimes(2);
  expect(element.shadowRoot?.querySelector("[part=status]")?.textContent).toBe(
    "Ranked by travel time; distances are straight-line.",
  );
  expect(resultLabels(element)).toEqual([
    "Far School · 1.9 km · 1 min",
    "Near School · 104 m · 10 min",
    "Out Of Range · 37.1 km · no route",
  ]);
  expect(element.results[0]?.results.at(-1)?.unreachable).toBe(true);
});

it("<honua-nearby>: states in words that the provider has no travel-time areas and requests none", async () => {
  const element = mount();
  const provider = routing(["route"]);
  element.routing = provider;
  element.setAttribute("isochrone-minutes", "10");
  const changes: HonuaNearbyChangeDetail[] = [];
  element.addEventListener("honua-nearby-change", (event) => changes.push(event.detail));
  element.origin = ORIGIN;
  await flush();
  expect(provider.isochrone).not.toHaveBeenCalled();
  expect(changes.at(-1)?.isochroneUnsupported).toEqual({
    status: "unsupported",
    capability: "isochrone",
    providerId: "fixture",
  });
  const line = element.shadowRoot?.querySelector("[part=travel-time-areas]");
  expect(line?.textContent).toBe("Travel-time areas are not available from this routing provider.");
  expect(line?.getAttribute("role")).toBe("status");
  expect(element.shadowRoot?.querySelector("[role=alert]")).toBeNull();
});
