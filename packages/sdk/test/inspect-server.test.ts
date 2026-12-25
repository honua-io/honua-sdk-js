import { HonuaAbortError, type SourceMetadata, createHonua } from "@honua/sdk";
import { expect, it, vi } from "vitest";

const ROOT = "https://gis.test/city";
const LAYER = `${ROOT}/rest/services/parks/FeatureServer/0`;
const MANIFEST = `${ROOT}/api/v1/capabilities/manifest`;
const COLLECTION = `${ROOT}/ogc/features/collections/parks`;
const REL = "http://www.opengis.net/def/rel/ogc/1.0";

const manifestWith = (stream: { readonly available: boolean }) => ({
  capabilities: [
    { id: "api.features", available: true },
    { id: "realtime.feature-streams", supported: true, ...stream },
  ],
});
const refuse = (status: number) => () => Response.json({ title: "Refused" }, { status });

/** A server that has these replies at these addresses, and nothing else. */
function serverWith(replies: Readonly<Record<string, unknown>>) {
  const requests: string[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const address = String(input).replace("?f=json", "");
    requests.push(address);
    const reply = replies[address] ?? refuse(404);
    return typeof reply === "function" ? reply() : Response.json(reply);
  };
  return { fetch, requests };
}

const DESCRIBED = { [LAYER]: { name: "Parks", capabilities: "Query,Update" } };

it.each([
  ["sends changes", { [MANIFEST]: manifestWith({ available: true }) }, true],
  ["does not send changes now", { [MANIFEST]: manifestWith({ available: false }) }, false],
  ["does not tell what it can do", {}, false],
  ["fails to tell what it can do", { [MANIFEST]: refuse(503) }, false],
  ["tells it in another form", { [MANIFEST]: { capabilities: "Query" } }, false],
] as const)("says whether a layer streams for a server that %s", async (_what, replies, stream) => {
  const { fetch } = serverWith({ ...DESCRIBED, ...replies });
  for (const transport of ["http", "grpc-web"] as const) {
    await using client = createHonua({ baseUrl: ROOT, fetch, transport });
    expect((await client.layer("parks", 0).inspect()).capabilities.stream, transport).toBe(stream);
  }
});

it("asks a server once whether it sends changes, and again when the caller refreshes", async () => {
  const second = `${ROOT}/rest/services/parks/FeatureServer/1`;
  const { fetch, requests } = serverWith({ ...DESCRIBED, [second]: {}, [MANIFEST]: manifestWith({ available: true }) });
  await using client = createHonua({ baseUrl: ROOT, fetch, transport: "http" });
  const asked = () => requests.filter((address) => address === MANIFEST).length;
  await Promise.all([client.layer("parks", 0).inspect(), client.layer("parks", 1).inspect()]);
  await client.layer("parks", 0).inspect();
  expect(asked()).toBe(1);
  await client.layer("parks", 0).inspect({ refresh: true });
  expect(asked()).toBe(2);
});

it("asks again after a failure that can pass", async () => {
  const replies = [refuse(503), () => Response.json(manifestWith({ available: true }))];
  const { fetch, requests } = serverWith({ ...DESCRIBED, [MANIFEST]: () => replies.shift()!() });
  await using client = createHonua({ baseUrl: ROOT, fetch, transport: "http" });
  const layer = client.layer("parks", 0);
  expect((await layer.inspect()).capabilities.stream).toBe(false);
  expect((await layer.inspect()).capabilities.stream).toBe(true);
  expect(requests.filter((address) => address === LAYER)).toHaveLength(1);
});

it.each(["http", "grpc-web"] as const)(
  "ends a cancelled call that others still wait for, over %s",
  async (transport) => {
    const [manifest, isAsked] = [Promise.withResolvers<Response>(), Promise.withResolvers<void>()];
    const askManifest = () => {
      isAsked.resolve();
      return manifest.promise;
    };
    const { fetch } = serverWith({ ...DESCRIBED, [MANIFEST]: askManifest });
    await using client = createHonua({ baseUrl: ROOT, fetch, transport });
    const caller = new AbortController();
    const cancelled = client
      .layer("parks", 0)
      .inspect({ signal: caller.signal })
      .catch((error) => error);
    const other = client.layer("parks", 0).inspect();
    await isAsked.promise;
    caller.abort();
    const turns = new Promise((resolve) => setTimeout(resolve, 0, "still waits"));
    expect(await Promise.race([cancelled, turns])).toBeInstanceOf(HonuaAbortError);
    manifest.resolve(Response.json(manifestWith({ available: true })));
    expect((await other).capabilities.stream).toBe(true);
  },
);

const PROPERTIES = {
  shape: { $ref: "https://geojson.org/schema/Geometry.json" },
  outline: { format: "geometry-polygon" },
  name: { type: "string", title: "Name" },
  area: { type: ["number", "null"] },
  trees: { type: "integer" },
  open: { type: "boolean" },
  opened: { type: "string", format: "date" },
  seen: { type: "string", format: "date-time" },
  tags: { type: "array" },
  other: {},
};
const FIELDS: SourceMetadata["fields"] = [
  { name: "name", type: "string", alias: "Name" },
  { name: "area", type: "number" },
  { name: "trees", type: "number" },
  { name: "open", type: "boolean" },
  { name: "opened", type: "date" },
  { name: "seen", type: "date" },
  { name: "tags", type: "json" },
  { name: "other", type: "unknown" },
];
const linkTo = (kind: string, rel = `${REL}/${kind}`) => ({ rel, href: `${COLLECTION}/${kind}` });
const inspectCollection = async (replies: Readonly<Record<string, unknown>>, address = COLLECTION) => {
  const { fetch } = serverWith(replies);
  await using client = createHonua({ fetch, retries: 0 });
  return (await client.open(address)).inspect();
};

it.each([
  ["queryables", "its standard address", linkTo("queryables")],
  ["schema", "its standard address", linkTo("schema")],
  ["queryables", "a short name", linkTo("queryables", "[ogc-rel:queryables]")],
  ["queryables", "a relative address", { ...linkTo("queryables"), href: new URL(`${COLLECTION}/queryables`).pathname }],
])("returns the fields that the %s of a collection list, linked by %s", async (kind, _by, link) => {
  const listed = { properties: PROPERTIES };
  const replies = { [COLLECTION]: { title: "Parks", links: [link] }, [`${COLLECTION}/${kind}`]: listed };
  expect(await inspectCollection(replies)).toMatchObject({ name: "Parks", fields: FIELDS });
  expect((await inspectCollection(replies, `${COLLECTION}/items`)).fields).toEqual(FIELDS);
});

it("prefers the schema of a collection, which has every field, to its queryables", async () => {
  const replies = {
    [COLLECTION]: { links: [linkTo("queryables"), linkTo("schema")] },
    [`${COLLECTION}/queryables`]: { properties: { name: { type: "string" } } },
    [`${COLLECTION}/schema`]: { properties: PROPERTIES },
  };
  expect((await inspectCollection(replies)).fields).toEqual(FIELDS);
});

it.each([
  ["no link to them", { [COLLECTION]: { title: "Parks" } }],
  ["a link to nothing", { [COLLECTION]: { title: "Parks", links: [linkTo("queryables")] } }],
])("returns no fields for a collection that has %s", async (_what, replies) => {
  expect(await inspectCollection(replies)).toMatchObject({ name: "Parks", fields: [] });
});

it.each([
  ["answers 503", refuse(503)],
  [
    "cannot be reached",
    () => {
      throw new TypeError("Failed to fetch");
    },
  ],
])("tells where a collection is while the list of its fields %s, and asks for the list again", async (_what, fail) => {
  const answers = [fail, () => Response.json({ properties: PROPERTIES })];
  const { fetch, requests } = serverWith({
    [COLLECTION]: { extent: { spatial: { bbox: [[1, 2, 3, 4]] } }, links: [linkTo("queryables")] },
    [`${COLLECTION}/queryables`]: () => answers.shift()!(),
  });
  await using client = createHonua({ fetch, retries: 0 });
  const source = await client.open(COLLECTION);
  expect(await source.inspect({ stream: false })).toMatchObject({ bbox: [1, 2, 3, 4], fields: [] });
  expect(await source.inspect()).toMatchObject({ bbox: [1, 2, 3, 4], fields: FIELDS });
  expect(requests.filter((address) => address === COLLECTION)).toHaveLength(1);
});

it("ends a cancelled call while the list of fields is read", async () => {
  const { fetch, requests } = serverWith({
    [COLLECTION]: { links: [linkTo("queryables")] },
    [`${COLLECTION}/queryables`]: () => new Promise(() => {}),
  });
  await using client = createHonua({ fetch, retries: 0 });
  const caller = new AbortController();
  const cancelled = (await client.open(COLLECTION)).inspect({ signal: caller.signal });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  caller.abort();
  await expect(cancelled).rejects.toBeInstanceOf(HonuaAbortError);
});

it("does not ask about streams when the caller does not want to know", async () => {
  const extent = { xmin: 1, ymin: 2, xmax: 3, ymax: 4 };
  const { fetch, requests } = serverWith({ [LAYER]: { extent } });
  await using client = createHonua({ baseUrl: ROOT, fetch, transport: "http" });
  const { bbox, capabilities } = await client.layer("parks", 0).inspect({ stream: false });
  expect(bbox).toEqual([1, 2, 3, 4]);
  expect(capabilities.stream).toBe(false);
  expect(requests).toEqual([LAYER]);
});
