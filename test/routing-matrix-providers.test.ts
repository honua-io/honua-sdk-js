import { expect, it, vi } from "vitest";

import { HonuaHttpError } from "../src/core/errors.js";
import { osrmRoutingProvider, supportsTravelMatrix, valhallaRoutingProvider } from "../src/routing/index.js";

const origin = { longitude: -157.858, latitude: 21.306 };
const destinations = [
  { longitude: -157.85, latitude: 21.3 },
  { longitude: -157.84, latitude: 21.31 },
];

function respondWith(body: unknown) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body)));
}

it("OSRM matrix: one /table request from source 0 with null cells read as no route", async () => {
  const fetchFn = respondWith({ code: "Ok", durations: [[300, null]], distances: [[2500, null]] });
  const provider = osrmRoutingProvider({ baseUrl: "https://osrm.example.test/", fetchFn, profile: "car" });
  expect(supportsTravelMatrix(provider)).toBe(true);
  const result = await provider.matrix({ origin, destinations });
  const url = new URL(String(fetchFn.mock.calls[0]?.[0]));
  expect(url.pathname).toBe("/table/v1/car/-157.858,21.306;-157.85,21.3;-157.84,21.31");
  expect(url.searchParams.get("sources")).toBe("0");
  expect(url.searchParams.get("destinations")).toBe("1;2");
  expect(url.searchParams.get("annotations")).toBe("duration,distance");
  expect(result.costs).toEqual([{ durationSeconds: 300, distanceMeters: 2500 }, undefined]);
  expect(result.provenance.provider).toBe("osrm");
});

it("OSRM matrix: an error code or a short row is a typed HTTP error", async () => {
  const failing = osrmRoutingProvider({
    baseUrl: "https://osrm.example.test",
    fetchFn: respondWith({ code: "NoTable" }),
  });
  await expect(failing.matrix({ origin, destinations })).rejects.toBeInstanceOf(HonuaHttpError);
  const short = osrmRoutingProvider({
    baseUrl: "https://osrm.example.test",
    fetchFn: respondWith({ code: "Ok", durations: [[300]] }),
  });
  await expect(short.matrix({ origin, destinations })).rejects.toThrow(/OSRM table error/);
  await expect(short.matrix({ origin, destinations: [] })).rejects.toThrow(/at least one destination/);
});

it("Valhalla matrix: one /sources_to_targets request; kilometres become metres and null cells no route", async () => {
  const fetchFn = respondWith({
    sources_to_targets: [
      [
        { to_index: 1, time: null, distance: null },
        { to_index: 0, time: 420, distance: 3.2 },
      ],
    ],
  });
  const provider = valhallaRoutingProvider({ baseUrl: "https://valhalla.example.test", fetchFn, costing: "bicycle" });
  const result = await provider.matrix({ origin, destinations });
  const url = new URL(String(fetchFn.mock.calls[0]?.[0]));
  expect(url.pathname).toBe("/sources_to_targets");
  expect(JSON.parse(url.searchParams.get("json") ?? "{}")).toEqual({
    sources: [{ lat: 21.306, lon: -157.858 }],
    targets: [
      { lat: 21.3, lon: -157.85 },
      { lat: 21.31, lon: -157.84 },
    ],
    costing: "bicycle",
    units: "kilometers",
  });
  expect(result.costs).toEqual([{ durationSeconds: 420, distanceMeters: 3200 }, undefined]);
});

it("Valhalla matrix: an error body is a typed HTTP error", async () => {
  const provider = valhallaRoutingProvider({
    baseUrl: "https://valhalla.example.test",
    fetchFn: respondWith({ error: "Exceeded max locations" }),
  });
  await expect(provider.matrix({ origin, destinations })).rejects.toThrow(/Exceeded max locations/);
});
