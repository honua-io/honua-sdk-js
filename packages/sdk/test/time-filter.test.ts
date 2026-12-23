import { type HonuaQuery, type HonuaSource, createHonua, filter } from "@honua/sdk";
import type { Feature } from "geojson";
import { expect, it } from "vitest";

const DAYS = [
  "2026-01-31T23:59:59Z",
  "2026-02-01T00:00:00Z",
  "2026-02-15T10:00:00+10:00",
  null,
  "2026-03-01T00:00:00Z",
];
const ROWS: Feature[] = DAYS.map((seen, id) => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [id, 0] },
  properties: { id, seen, note: "2026" },
}));
const FEBRUARY = ["2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"] as const;

const file = (body: unknown) => createHonua({ fetch: async () => Response.json(body) });
const SOURCES: readonly (readonly [string, (rows: Feature[]) => Promise<HonuaSource>])[] = [
  ["in memory", (features) => createHonua().open({ features })],
  ["a GeoJSON file", (features) => file({ type: "FeatureCollection", features }).open("https://files.test/a.geojson")],
];

it.each(SOURCES)("applies the time of a query to rows of %s, both ends included", async (_name, open) => {
  const source = await open(ROWS);
  const idsFor = async (query: HonuaQuery) => (await source.query(query)).features.map(({ id }) => id);
  expect(await idsFor({ time: FEBRUARY })).toEqual([1, 2, 4]);
  expect(await idsFor({ time: [new Date(FEBRUARY[0]), "2026-02-28"] })).toEqual([1, 2]);
  expect(await idsFor({ time: FEBRUARY, filter: filter.gt("id", 1), limit: 1, fields: ["note"] })).toEqual([2]);
  expect(await source.count({ time: FEBRUARY })).toBe(3);
  expect(await source.extent({ time: FEBRUARY })).toEqual([1, 0, 4, 0]);
});

it.each(SOURCES)("refuses a time for rows of %s that do not have one field with dates", async (_name, open) => {
  const withEnd = ROWS.map((row) => ({ ...row, properties: { ...row.properties, ended: "2026-05-01" } }));
  await expect((await open(withEnd)).query({ time: FEBRUARY })).rejects.toThrow('"seen", "ended"');
  const withoutDates = ROWS.map((row) => ({ ...row, properties: { note: "a" } }));
  await expect((await open(withoutDates)).query({ time: FEBRUARY })).rejects.toThrow("no field with dates");
});

it.each(SOURCES)("finds nothing in time when %s has no rows", async (_name, open) => {
  expect(await (await open([])).count({ time: FEBRUARY })).toBe(0);
});

it("refuses a time that is not a date", async () => {
  const source = await createHonua().open({ features: ROWS });
  await expect(source.query({ time: ["yesterday", FEBRUARY[1]] })).rejects.toThrow('"yesterday"');
});

it("does not take text for dates when the fields are declared", async () => {
  const source = await createHonua().open({ features: ROWS, fields: [{ name: "seen", type: "string" }] });
  await expect(source.query({ time: FEBRUARY })).rejects.toThrow("no field with dates");
});

it("prefers the field that was declared to hold dates", async () => {
  const features = ROWS.map((row) => ({ ...row, properties: { ...row.properties, ended: "2026-05-01" } }));
  const source = await createHonua().open({ features, fields: [{ name: "seen", type: "date" }] });
  expect(await source.count({ time: FEBRUARY })).toBe(3);
});
