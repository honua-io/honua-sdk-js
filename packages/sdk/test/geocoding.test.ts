import { createHonua } from "@honua/sdk";
import { createGeocoder } from "@honua/sdk/geocoding";
import { expect, it } from "vitest";

const baseUrl = "https://gis.example.org/city";
const spatialReference = { wkid: 4326, latestWkid: 4326 };
const candidate = {
  address: "Wailuku, Hawaii",
  location: { x: -156.5, y: 20.89, spatialReference },
  score: 91.5,
  attributes: { Match_addr: "Wailuku, Hawaii", Xmin: "-156.6", Ymin: "20.8", Xmax: "-156.4", Ymax: "20.9" },
};
const wailuku = {
  label: "Wailuku, Hawaii",
  coordinates: [-156.5, 20.89],
  bbox: [-156.6, 20.8, -156.4, 20.9],
  score: 91.5,
  attributes: candidate.attributes,
};

/** A geocode service that knows one operation, as the server spells it, and answers no other address. */
function geocodeService(operation: string, body: unknown, status = 200) {
  const requests: Record<string, string>[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname !== `/city/rest/services/${operation}`)
      return Response.json({ message: "No such endpoint" }, { status: 404 });
    requests.push(Object.fromEntries(init?.method === "POST" ? (init.body as URLSearchParams) : url.searchParams));
    return Response.json(body, { status });
  };
  return { client: createHonua({ baseUrl, retries: 0, fetch }), requests };
}

it("finds places by text", async () => {
  const { client, requests } = geocodeService("GeocodeServer/findAddressCandidates", {
    spatialReference,
    candidates: [candidate, { address: "Nowhere", location: null, score: 0 }],
  });
  const found = await createGeocoder(client).forward("Wailuku", {
    limit: 3,
    near: [-156.4, 20.8],
    bbox: [-157, 20, -156, 21],
    countryCodes: ["us", "ca"],
    magicKey: "k1",
  });
  expect(found).toEqual([wailuku]);
  expect(requests).toEqual([
    {
      f: "json",
      singleLine: "Wailuku",
      maxLocations: "3",
      location: "-156.4,20.8",
      searchExtent: "-157,20,-156,21",
      countryCodes: "us,ca",
      magicKey: "k1",
      outSR: "4326",
      outFields: "*",
    },
  ]);
});

it("asks the locator that the caller names", async () => {
  const { client } = geocodeService("County%20Roads/GeocodeServer/findAddressCandidates", { candidates: [candidate] });
  expect(await createGeocoder(client, { locator: "County Roads" }).forward("Wailuku")).toEqual([wailuku]);
});

it("suggests completions", async () => {
  const suggestions = [{ text: "Wailuku, Hawaii", magicKey: "k1", isCollection: false }];
  const { client, requests } = geocodeService("GeocodeServer/suggest", { suggestions });
  expect(await createGeocoder(client).suggest("Wail", { limit: 5 })).toEqual(suggestions);
  expect(requests).toEqual([{ f: "json", text: "Wail", maxSuggestions: "5" }]);
});

it("finds the address at a position", async () => {
  const address = { Match_addr: "Wailuku, Hawaii", City: "Wailuku" };
  const { client, requests } = geocodeService("GeocodeServer/reverseGeocode", {
    address,
    location: candidate.location,
  });
  expect(await createGeocoder(client).reverse([-156.5, 20.89])).toEqual({
    label: "Wailuku, Hawaii",
    coordinates: [-156.5, 20.89],
    attributes: address,
  });
  expect(requests).toEqual([{ f: "json", location: "-156.5,20.89", outSR: "4326" }]);
});

it("resolves to null only where the server knows no address", async () => {
  const refusal = (message: string) =>
    createGeocoder(
      geocodeService("GeocodeServer/reverseGeocode", { error: { code: 404, message, details: [] } }).client,
    ).reverse([0, 0]);
  expect(await refusal("No matching address was found for the supplied location.")).toBeNull();
  await expect(refusal("Geocoding service is disabled.")).rejects.toMatchObject({ status: 404 });
});

it("looks many addresses up in the order given, with null for one not found", async () => {
  const { client, requests } = geocodeService("GeocodeServer/geocodeAddresses", {
    spatialReference,
    locations: [
      { resultId: 2, ...candidate },
      { resultId: 0, address: "", location: null, score: 0 },
    ],
  });
  const geocoder = createGeocoder(client);
  expect(await geocoder.batch(["Nowhere", "Lost", "Wailuku"])).toEqual([null, null, wailuku]);
  expect(JSON.parse(requests[0].addresses).records).toEqual([
    { attributes: { OBJECTID: 0, SingleLine: "Nowhere" } },
    { attributes: { OBJECTID: 1, SingleLine: "Lost" } },
    { attributes: { OBJECTID: 2, SingleLine: "Wailuku" } },
  ]);
  expect(await geocoder.batch([])).toEqual([]);
  expect(requests).toHaveLength(1);
});

it("raises the server's reason when no provider is set up", async () => {
  const message = "Geocoding provider not found or not configured";
  const { client } = geocodeService("GeocodeServer/findAddressCandidates", { error: { code: 400, message } });
  await expect(createGeocoder(client).forward("Wailuku")).rejects.toMatchObject({ kind: "validation", message });
});
