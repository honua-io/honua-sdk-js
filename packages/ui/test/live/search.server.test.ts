import type { HonuaClient } from "@honua/sdk";
import type { LoadMode } from "@honua/sdk/query";
import { ExplorationContext } from "@honua/ui";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { rowNamed } from "../../../sdk/test/live/edit-cases.js";
import { type LayerName, resetData } from "../../../sdk/test/live/environment.js";
import { type Transport, connect, openLayer } from "../../../sdk/test/live/sources.js";

const TRANSPORTS = ["geoservices-rest", "ogc-features", "odata", "grpc", "wfs"] as const;
const SIGNS = "Ōpūnake 50%_off O'Brien \\ end";

let client: HonuaClient;
beforeAll(async () => {
  resetData();
  client = connect();
  const editable = await openLayer({ transport: "geoservices-rest", layer: "editable", client });
  expect((await editable.applyEdits({ adds: [rowNamed(SIGNS), rowNamed("50 cents off")] })).committed).toBe(true);
});
afterAll(async () => {
  resetData();
  await client.dispose();
});
const contexts: ExplorationContext[] = [];
afterEach(() => {
  for (const context of contexts.splice(0)) context.dispose();
});

async function foundBy(transport: Transport, layer: LayerName, search: { text: string; load: LoadMode }) {
  const context = new ExplorationContext();
  contexts.push(context);
  await context.attachSource(await openLayer({ transport, layer, client }), { load: search.load });
  context.setSearch(search.text);
  await expect.poll(() => context.getSnapshot().refreshing).toBe(false);
  const { error, features } = context.getSnapshot();
  expect(error).toBeNull();
  return features.map(({ id, properties }) => String(id ?? properties?.objectid ?? properties?.ObjectId)).sort();
}

const SEARCHES: readonly [LayerName, string, number?][] = [
  ["points_900", "POINT 77"],
  ["points_900", "group-2"],
  ["points_900", "7"],
  ["points_900", "2026-01-02"],
  ["points_900", "no such place", 0],
  ["editable", "Editable 1"],
  ["editable", "tags"],
  ["editable", "50%_OFF", 1],
  ["editable", "ōpūnake", 1],
  ["editable", "o'brien \\", 1],
  ["editable", "b2dda408-7670-2a47-3e4a-b72b421d56f0", 1],
];
/** The collection does not list its field with parts among the ones to filter by, so no search looks at it. */
const isListed = (transport: Transport, text: string) => transport !== "ogc-features" || text !== "tags";
it.each(SEARCHES.flatMap((search) => TRANSPORTS.map((transport) => [transport, ...search] as const)))(
  "finds the same rows in the browser and on the server over %s in %s for %s",
  async (transport, layer, text, count) => {
    const inBrowser = await foundBy(transport, layer, { text, load: "all" });
    const onServer = await foundBy(transport, layer, { text, load: "page" });
    expect(onServer).toEqual(inBrowser);
    if (!isListed(transport, text)) expect(inBrowser).toEqual([]);
    else if (count === undefined) expect(inBrowser.length).toBeGreaterThan(0);
    else expect(inBrowser).toHaveLength(count);
  },
);
