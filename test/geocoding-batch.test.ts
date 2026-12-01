import { describe, expect, it, vi } from "vitest";
import { HonuaGeocodingClient } from "../src/geocoding/index.js";

const SAMPLE_BATCH_RESPONSE = {
  spatialReference: { wkid: 4326, latestWkid: 4326 },
  locations: [
    {
      resultId: 1,
      address: "1 Honolulu Pl, Honolulu, HI",
      location: { x: -157.8583, y: 21.3069 },
      score: 98.5,
      attributes: { ResultID: "1", City: "Honolulu" },
    },
    {
      resultId: 42,
      address: "",
      location: null,
      score: 0,
      attributes: { ResultID: "42" },
    },
  ],
};

function makeBatchFetch(captured: { url: string; method?: string; body?: string }[]): typeof fetch {
  return vi.fn<typeof fetch>(async (input, init) => {
    captured.push({ url: String(input), method: init?.method, body: String(init?.body ?? "") });
    return new Response(JSON.stringify(SAMPLE_BATCH_RESPONSE), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

describe("HonuaGeocodingClient.batchGeocode", () => {
  it("POSTs form-encoded addresses to /GeocodeServer/geocodeAddresses and correlates matched/unmatched slots", async () => {
    const captured: { url: string; method?: string; body?: string }[] = [];
    const client = new HonuaGeocodingClient({
      baseUrl: "https://geo.honua.example",
      locatorName: "World",
      apiKey: "test-key",
      fetchFn: makeBatchFetch(captured),
    });
    const results = await client.batchGeocode(
      ["1 Honolulu Pl, HI", { objectId: 42, address: "Nowhere", city: "None", countryCode: "US" }],
      { spatialReferenceWkid: 4326, countryCodes: "US", outFields: ["City"], provider: "nominatim" },
    );

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ resultId: 1, matched: true, latitude: 21.3069, longitude: -157.8583 });
    expect(results[1]).toMatchObject({ resultId: 42, matched: false, latitude: null, longitude: null, score: 0 });
    expect(captured[0]?.url).toBe("https://geo.honua.example/rest/services/World/GeocodeServer/geocodeAddresses");
    expect(captured[0]?.method).toBe("POST");
    const params = new URLSearchParams(captured[0]?.body);
    expect([params.get("outSR"), params.get("countryCode"), params.get("outFields"), params.get("provider")]).toEqual([
      "4326",
      "US",
      "City",
      "nominatim",
    ]);
    const addresses = JSON.parse(params.get("addresses") ?? "{}") as {
      records: { attributes: Record<string, unknown> }[];
    };
    expect(addresses.records[0]?.attributes).toEqual({ OBJECTID: 1, SingleLine: "1 Honolulu Pl, HI" });
    expect(addresses.records[1]?.attributes).toEqual({
      OBJECTID: 42,
      Address: "Nowhere",
      City: "None",
      CountryCode: "US",
    });
  });
});

describe("HonuaGeocodingClient.batchGeocode errors", () => {
  it("short-circuits empty input without making a network request and surfaces GeoServices errors", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: { code: 400, message: "Batch cap exceeded" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const client = new HonuaGeocodingClient({ baseUrl: "https://geo.honua.example", fetchFn });
    expect(await client.batchGeocode([])).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(client.batchGeocode(["123 Main St"])).rejects.toThrow(/Batch cap exceeded/);
  });
});

describe("HonuaGeocodingClient.batchGeocode body abort", () => {
  it("keeps caller abort signal attached until response body consumption finishes", async () => {
    const caller = new AbortController();
    const fetchFn = vi.fn<typeof fetch>(async (_input, init) => {
      const signal = init?.signal;
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "Content-Type": "application/json" }),
        json: () =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
            queueMicrotask(() => caller.abort());
          }),
      } as unknown as Response;
    });
    const client = new HonuaGeocodingClient({ baseUrl: "https://geo.honua.example", fetchFn });
    await expect(client.batchGeocode(["123 Main St"], { signal: caller.signal })).rejects.toMatchObject({
      name: "HonuaAbortError",
    });
  });
});
