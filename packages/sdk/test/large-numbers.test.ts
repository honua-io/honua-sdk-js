import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHonua } from "@honua/sdk";
import { openLocalGeoJson } from "@honua/sdk/node";
import { expect, it } from "vitest";
import { connected, frame, streamReply } from "./support/event-stream.js";

const DOUBLES = "1e20,1.7976931348623157E+308,-1.7976931348623157e308,9007199254740994.0";
const VALUES = [1e20, Number.MAX_VALUE, -Number.MAX_VALUE, 9007199254740994];
const PAGE = `{"type":"FeatureCollection","features":[{"type":"Feature","id":1,"geometry":null,"properties":{"v":[${DOUBLES}],"digits":9007199254740993}}]}`;
const PROPERTIES = { v: VALUES, digits: "9007199254740993" };

function clientFor(body: string, type = "application/geo+json") {
  return createHonua({ fetch: async () => new Response(body, { headers: { "Content-Type": type } }) });
}

it.each(["https://gis.example.org/collections/a/items", "https://gis.example.org/a.geojson"])(
  "reads the large decimal numbers of %s",
  async (address) => {
    const { features } = await (await clientFor(PAGE).open(address)).query();
    expect(features.map(({ properties }) => properties)).toEqual([PROPERTIES]);
  },
);

it("reads the large decimal numbers of an OData page", async () => {
  const client = clientFor(`{"value":[{"OBJECTID":1,"v":${Number.MAX_VALUE}}]}`, "application/json");
  const source = await client.open("https://gis.example.org/odata/Parcels", { protocol: "odata" });
  expect((await source.query()).features[0].properties).toMatchObject({ v: Number.MAX_VALUE });
});

it("reads the large decimal numbers of a stream", async () => {
  const data = { type: "feature-change", objectId: 1, operation: "insert", attributes: { v: "VALUE" } };
  const message = frame("feature-change", data).replace('"VALUE"', "1e20");
  const client = createHonua({
    baseUrl: "https://gis.example.org",
    fetch: async () => streamReply(connected + message),
  });
  const stream = client.layer("parks", 3).stream({ reconnect: false });
  for await (const { data: delta } of stream) expect(delta.feature?.properties).toEqual({ v: 1e20 });
  expect.assertions(1);
});

it("keeps every digit of the ids in a file on disk", async () => {
  const folder = await mkdtemp(join(tmpdir(), "honua-ids-"));
  try {
    const path = join(folder, "places.geojson");
    await writeFile(path, PAGE.replace('"id":1', '"id":9007199254740993'));
    const [{ id, properties }] = (await (await openLocalGeoJson(path)).query()).features;
    expect(id).toBe("9007199254740993");
    expect(properties).toEqual(PROPERTIES);
  } finally {
    await rm(folder, { recursive: true });
  }
});
