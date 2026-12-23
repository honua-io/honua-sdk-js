import { createHonua } from "@honua/sdk";
import { expect, it, vi } from "vitest";
import { createEditServer } from "./support/edit-server.js";

const layerUrl = "https://services.example.org/rest/services/Maui/FeatureServer/0";
const adds = [{ type: "Feature" as const, geometry: null, properties: { name: "one" } }];

it.each([layerUrl, "https://example.org/wfs/parcels"])(
  "reports a lost reply from %s as unknown, unless a key makes the repeat safe",
  async (url) => {
    const fetch = vi.fn(async () => {
      throw new TypeError("connection reset");
    });
    await using client = createHonua({ fetch });
    const source = await client.open(url);
    await expect(source.applyEdits({ adds })).rejects.toMatchObject({
      code: "honua.edit.indeterminate",
      retryable: false,
      cause: { kind: "network" },
    });
    await expect(source.applyEdits({ adds }, { idempotencyKey: "k" })).rejects.toMatchObject({
      kind: "network",
      retryable: true,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

it("keeps a rate-limited edit retryable because the server did not apply it", async () => {
  await using client = createHonua({ fetch: async () => new Response("", { status: 429 }) });
  const source = await client.open(layerUrl);
  await expect(source.applyEdits({ adds })).rejects.toMatchObject({ kind: "rate_limit", retryable: true });
});

it("leaves a geometry that an update omits out of the request", async () => {
  const server = createEditServer([{ OBJECTID: 7, name: "old", status: "open" }]);
  await using client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  await source.applyEdits({ updates: [{ type: "Feature", id: 7, properties: { name: "new" } }] });
  expect(JSON.parse(server.requests[0].form.get("updates")!)).toEqual([{ attributes: { name: "new", OBJECTID: 7 } }]);
  expect(server.rows.get(7)).toEqual({ OBJECTID: 7, name: "new", status: "open" });
});

it("merges an in-memory update into the stored feature", async () => {
  const geometry = { type: "Point" as const, coordinates: [1, 2] };
  await using client = createHonua();
  const source = await client.open({
    features: [{ type: "Feature", id: 7, geometry, properties: { name: "old", status: "open" } }],
  });
  await source.applyEdits({ updates: [{ type: "Feature", id: 7, properties: { name: "new" } }] });
  expect((await source.query()).features[0]).toMatchObject({ geometry, properties: { name: "new", status: "open" } });

  const [withoutShape] = (await source.query({ includeGeometry: false })).features;
  expect(withoutShape.geometry).toBeNull();
  await source.applyEdits({ updates: [withoutShape] });
  expect((await source.query()).features[0].geometry).toEqual(geometry);
});
