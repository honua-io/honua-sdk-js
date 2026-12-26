import { createHonua } from "@honua/sdk";
import { eachFeature } from "@honua/sdk/query";
import { expect, it } from "vitest";

const feature = (id: number) => ({
  type: "Feature" as const,
  id,
  geometry: { type: "Point" as const, coordinates: [id, 0] },
  properties: { idx: id },
});

it("yields every feature lazily across pages and honors offset and limit", async () => {
  await using client = createHonua();
  const source = await client.open({ id: "pts", features: [1, 2, 3, 4, 5].map(feature) });
  const collected: number[] = [];
  for await (const row of eachFeature(source, { offset: 1, limit: 3 })) {
    collected.push(Number(row.id));
  }
  expect(collected).toEqual([2, 3, 4]);

  const empty: number[] = [];
  for await (const row of eachFeature(source, { limit: 0 })) empty.push(Number(row.id));
  expect(empty).toEqual([]);
});

it("stops early when the caller breaks or aborts", async () => {
  const seenOffsets: number[] = [];
  await using client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async (input) => {
      const offset = Number(new URL(String(input)).searchParams.get("resultOffset") ?? 0);
      seenOffsets.push(offset);
      return Response.json({
        type: "FeatureCollection",
        features: [feature(offset + 1), feature(offset + 2)],
        exceededTransferLimit: true,
      });
    },
  });
  const source = client.layer("pts", 0);
  const ids: number[] = [];
  for await (const row of eachFeature(source, { limit: 10 })) {
    ids.push(Number(row.id));
    if (ids.length === 1) break;
  }
  expect(ids).toEqual([1]);
  expect(seenOffsets).toEqual([0]);

  const ac = new AbortController();
  ac.abort();
  await expect(eachFeature(source, {}, { signal: ac.signal }).next()).rejects.toThrow();
});
