import { type FeatureDelta, type HonuaStream, createHonua } from "@honua/sdk";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { rowNamed } from "./edit-cases.js";
import { LAYERS, SERVICE, environment, resetData } from "./environment.js";

const { proxyUrl, prefixedUrl, apiKey } = environment;
const editor = createHonua({ baseUrl: proxyUrl, apiKey }).layer(SERVICE, LAYERS.editable);

beforeAll(resetData);
afterAll(resetData);

const added = rowNamed("streamed");

/** Create, rename and delete one feature. */
async function editOnce(): Promise<number> {
  const { adds } = await editor.applyEdits({ adds: [added] });
  expect(adds).toEqual([{ id: expect.any(Number), success: true }]);
  const id = Number(adds[0].id);
  await editor.applyEdits({ updates: [{ type: "Feature", id, properties: { name: "renamed" } }] });
  await editor.applyEdits({ deletes: [id] });
  return id;
}

async function readUntilDeleted(stream: HonuaStream): Promise<{ changes: FeatureDelta[]; cursors: string[] }> {
  const changes: FeatureDelta[] = [];
  const cursors: string[] = [];
  for await (const { data, cursor } of stream) {
    changes.push(data);
    cursors.push(String(cursor));
    if (data.kind === "delete") break;
  }
  return { changes, cursors };
}

const whenLive = (stream: HonuaStream) => vi.waitFor(() => expect(stream.state).toBe("live"), 10_000);

it.each([
  ["geoservices", proxyUrl],
  ["grpc", proxyUrl],
  ["geoservices", prefixedUrl],
] as const)("receives a create, an update and a delete once each from a %s layer at %s", async (protocol, baseUrl) => {
  await using client = createHonua({ baseUrl, apiKey });
  const stream = client.layer(SERVICE, LAYERS.editable, { protocol }).stream();
  await whenLive(stream);
  const reading = readUntilDeleted(stream);
  const id = await editOnce();
  const { changes } = await reading;
  expect(changes.map(({ operation }) => operation)).toEqual(["insert", "update", "delete"]);
  expect(changes.map((change) => Number(change.id))).toEqual([id, id, id]);
  expect(changes[0].feature).toMatchObject({ properties: added.properties });
  const { coordinates } = changes[0].feature?.geometry as typeof added.geometry;
  expect(coordinates[0]).toBeCloseTo(-157.8, 6);
  expect(coordinates[1]).toBeCloseTo(21.3, 6);
  expect(changes[1].feature).toMatchObject({ properties: { ...added.properties, name: "renamed" } });
});

it("resumes after a cursor with the changes made in the meantime", async () => {
  const first = editor.stream();
  await whenLive(first);
  const reading = readUntilDeleted(first);
  await editOnce();
  const { cursors } = await reading;
  const { changes } = await readUntilDeleted(editor.stream({ cursor: cursors[0] }));
  expect(changes.map(({ operation }) => operation)).toEqual(["update", "delete"]);
});

it("starts with a snapshot of the layer", async () => {
  const { value } = await editor.stream({ snapshot: true })[Symbol.asyncIterator]().next();
  expect(value.data.kind).toBe("snapshot");
  expect(value.data.features).toHaveLength(await editor.count());
});

it("starts over when the cursor is unknown to the server", async () => {
  const { value } = await editor.stream({ cursor: "features:999999999" })[Symbol.asyncIterator]().next();
  expect(value.data).toMatchObject({ kind: "reset", reason: expect.any(String) });
});
