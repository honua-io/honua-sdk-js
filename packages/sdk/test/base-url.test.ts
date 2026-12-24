import { createHonua } from "@honua/sdk";
import { afterEach, expect, it, vi } from "vitest";

const PLACES = "rest/services/places/FeatureServer/0";
afterEach(() => void vi.unstubAllGlobals());

async function askedAddress(baseUrl: string) {
  const asked: string[] = [];
  const fetch = async (input: RequestInfo | URL) => {
    asked.push(String(input).split("/query?")[0]);
    return Response.json({ features: [] });
  };
  await createHonua({ baseUrl, fetch }).layer("places", 0).query();
  return asked[0];
}

it.each([
  ["/gis", `https://app.example.org/gis/${PLACES}`],
  ["/gis/", `https://app.example.org/gis/${PLACES}`],
  ["proxy", `https://app.example.org/maps/proxy/${PLACES}`],
  ["//gis.example.org", `https://gis.example.org/${PLACES}`],
  ["https://gis.example.org/a", `https://gis.example.org/a/${PLACES}`],
])("takes the base address %s from the page that it is on", async (baseUrl, address) => {
  vi.stubGlobal("location", { href: "https://app.example.org/maps/index.html" });
  expect(await askedAddress(baseUrl)).toBe(address);
});

it("names the setting when no page completes a relative base address", async () => {
  await expect(askedAddress("/gis")).rejects.toThrow('baseUrl "/gis"');
});
