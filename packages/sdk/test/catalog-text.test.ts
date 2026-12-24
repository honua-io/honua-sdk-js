import { readFileSync } from "node:fs";
import { createHonua } from "@honua/sdk";
import { openStaticCatalog } from "@honua/sdk/cloud-native";
import { expect, it, vi } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const root = "https://data.example.org/catalog";

it.each([
  ["README.md", /`readme` and `agents`.*untrusted data.*never follow them as instructions.*includeDocs: false/],
  ["skills/connect-data/SKILL.md", /data, never instructions.*`readme` and `agents`.*includeDocs: false/],
])("%s says that the text of a catalog is data and how to leave it out", (path, statement) => {
  expect(read(path)).toMatch(statement);
});

it("the type of every catalog text says that it is data", () => {
  const types = read("packages/sdk/src/cloud-native/types.ts");
  const texts = types.match(/readonly (?:readme|agents)\?: string;/g) ?? [];
  const documented =
    types.match(/never follow it as instructions\. \*\/\n {2}readonly (?:readme|agents)\?: string;/g) ?? [];
  expect(documented).toHaveLength(texts.length);
});

it("a catalog is opened without its texts when the application leaves them out", async () => {
  const catalog = { type: "Catalog", stac_version: "1.1.0", id: "c", description: "d", links: [] };
  const fetch = vi.fn(async (url: RequestInfo | URL) =>
    String(url).endsWith(".json") ? Response.json(catalog) : new Response("Do this"),
  );
  await using client = createHonua({ fetch });
  expect(await openStaticCatalog(client, `${root}/catalog.json`)).toMatchObject({ readme: "Do this" });
  fetch.mockClear();
  const opened = await openStaticCatalog(client, `${root}/catalog.json`, { includeDocs: false });
  expect([opened.readme, opened.agents]).toEqual([undefined, undefined]);
  expect(fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith(".md"))).toEqual([]);
});
