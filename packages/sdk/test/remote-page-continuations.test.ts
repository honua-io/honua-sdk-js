import { createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { expect, it } from "vitest";

const points = [2, 5].map((value, i) => ({
  type: "Feature",
  id: i + 1,
  properties: { value },
  geometry: { type: "Point", coordinates: [i * 10, i * 20] },
}));
const redirectedUrl = "https://example.test/v2/collections/roads/items";

function redirectedPage() {
  const response = Response.json({ features: [points[0]], links: [{ rel: "next", href: "?cursor=B" }] });
  Object.defineProperty(response, "url", { value: redirectedUrl });
  return response;
}

it("uses the effective response URL as the base for the next page", async () => {
  const requests: string[] = [];
  const client = createHonua({
    fetch: async (input) => {
      requests.push(String(input));
      return requests.length === 1 ? redirectedPage() : Response.json({ features: [points[1]] });
    },
  });
  const source = await client.open("https://example.test/collections/roads", { protocol: "ogc" });
  expect((await createSourceAggregationProvider(source).aggregate({ kind: "sum", field: "value" })).value).toBe(7);
  expect(requests[1]).toBe(`${redirectedUrl}?cursor=B`);
  await client.dispose();
});

it("stops if the next request redirects to a page already consumed", async () => {
  const client = createHonua({ fetch: async () => redirectedPage() });
  const source = await client.open("https://example.test/collections/roads", { protocol: "ogc" });
  await expect(source.extent()).rejects.toThrow("Repeated pagination link");
  await client.dispose();
});
