import { HonuaAbortError, HonuaTimeoutError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Feature, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { createHttpTransport } from "../src/http.js";

function square(minX: number, minY: number, maxX: number, maxY: number): Polygon {
  return {
    type: "Polygon",
    coordinates: [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ],
  };
}

describe("SDK review and security fixes", () => {
  it("trims trailing slashes in baseUrl in linear time without backtracking", () => {
    const start = performance.now();
    const transport = createHttpTransport({
      baseUrl: `https://example.test/api${"/".repeat(50_000)}`,
      fetch: vi.fn() as unknown as typeof fetch,
    });
    expect(transport.baseUrl).toBe("https://example.test/api");
    expect(transport.resolveUrl("///layers/0")).toBe("https://example.test/api/layers/0");
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("allocates unique monotonic IDs in memory sources after deletes", async () => {
    const client = createHonua({ fetch: vi.fn() as unknown as typeof fetch });
    const src = await client.open({
      type: "memory",
      id: "parcels",
      features: [
        { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "a" } },
        { type: "Feature", id: 2, geometry: { type: "Point", coordinates: [1, 1] }, properties: { name: "b" } },
      ],
    });

    await src.applyEdits({ deletes: [1] });
    const addRes = await src.applyEdits({
      adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [2, 2] }, properties: { name: "c" } }],
    });

    expect(addRes.committed).toBe(true);
    expect(addRes.adds[0].id).toBe(3);

    const all = await src.query({});
    expect(all.features.map((f) => f.id)).toEqual([2, 3]);

    // Updating ID 2 must only modify the original ID 2 feature, never the newly added one
    await src.applyEdits({
      updates: [
        { type: "Feature", id: 2, geometry: { type: "Point", coordinates: [1, 1] }, properties: { name: "b-updated" } },
      ],
    });
    const afterUpdate = await src.query({});
    expect(afterUpdate.features.find((f) => f.id === 2)?.properties.name).toBe("b-updated");
    expect(afterUpdate.features.find((f) => f.id === 3)?.properties.name).toBe("c");
  });

  it("preserves directional containment semantics for within and contains", async () => {
    const client = createHonua({ fetch: vi.fn() as unknown as typeof fetch });
    const innerSq = square(0.5, 0.5, 1.5, 1.5);
    const outerSq = square(0, 0, 2, 2);
    const overlapSq = square(1, 1, 3, 3);
    const donutOuter: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [3, 3],
          [7, 3],
          [7, 7],
          [3, 7],
          [3, 3],
        ],
      ],
    };

    const src = await client.open({
      type: "memory",
      id: "zones",
      features: [
        { type: "Feature", id: "inner", geometry: innerSq, properties: {} },
        { type: "Feature", id: "outer", geometry: outerSq, properties: {} },
        { type: "Feature", id: "overlap", geometry: overlapSq, properties: {} },
        { type: "Feature", id: "hole-point", geometry: { type: "Point", coordinates: [5, 5] }, properties: {} },
        { type: "Feature", id: "ring-point", geometry: { type: "Point", coordinates: [1, 1] }, properties: {} },
      ],
    });

    // Overlapping squares satisfy intersects, NOT within or contains
    const intersectsRes = await src.query({ intersects: overlapSq });
    expect(intersectsRes.features.map((f) => f.id)).toContain("outer");
    expect(intersectsRes.features.map((f) => f.id)).toContain("overlap");

    const withinOuter = await src.query({ within: outerSq });
    expect(withinOuter.features.map((f) => f.id).sort()).toEqual(["inner", "outer", "ring-point"]);

    const withinOverlap = await src.query({ within: overlapSq });
    expect(withinOverlap.features.map((f) => f.id)).toEqual(["overlap", "ring-point"]);

    const containsInner = await src.query({ contains: innerSq });
    expect(containsInner.features.map((f) => f.id).sort()).toEqual(["inner", "outer"]);

    // Point inside a polygon hole is NOT within the polygon
    const withinDonut = await src.query({ within: donutOuter });
    expect(withinDonut.features.map((f) => f.id)).not.toContain("hole-point");
    expect(withinDonut.features.map((f) => f.id)).toContain("ring-point");
  });

  it("evaluates SQL where clauses on local sources and rejects unsupported SQL", async () => {
    const client = createHonua({ fetch: vi.fn() as unknown as typeof fetch });
    const features: Feature[] = [
      {
        type: "Feature",
        id: 1,
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: { name: "Honolulu", status: "active", score: 25, note: null },
      },
      {
        type: "Feature",
        id: 2,
        geometry: { type: "Point", coordinates: [10, 10] },
        properties: { name: "Hilo", status: "inactive", score: 5, note: "ok" },
      },
    ];
    const src = await client.open({ type: "memory", id: "cities", features });

    expect((await src.query({ where: "1=0" })).features).toHaveLength(0);
    expect(await src.count({ where: "1=0" })).toBe(0);
    expect(await src.extent({ where: "1=0" })).toBeNull();

    expect((await src.query({ where: "1=1" })).features).toHaveLength(2);
    expect((await src.query({ where: "status = 'active' AND score >= 10" })).features.map((f) => f.id)).toEqual([1]);
    expect((await src.query({ where: "\"name\" LIKE 'Hon%' OR score IN (5, 6)" })).features.map((f) => f.id)).toEqual([
      1, 2,
    ]);
    expect((await src.query({ where: "note IS NULL" })).features.map((f) => f.id)).toEqual([1]);
    expect((await src.query({ where: "score BETWEEN 1 AND 10" })).features.map((f) => f.id)).toEqual([2]);

    await expect(src.query({ where: "EXISTS (SELECT 1 FROM other)" })).rejects.toThrow(HonuaValidationError);
  });

  it("keeps caller abort signal connected through streaming and JSON body consumption", async () => {
    let observedSignal: AbortSignal | undefined;
    let cancelCalled = false;

    const sseFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        start() {
          // Keep stream open until cancelled or aborted
        },
        cancel() {
          cancelCalled = true;
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });

    const client = createHonua({ baseUrl: "https://stream.test", fetch: sseFetch as unknown as typeof fetch });
    const stream = (await client.open({ type: "memory", id: "live", features: [] })).stream({
      url: "https://stream.test/events",
    });

    // Wait a tick for fetch to resolve and reader.read() to start
    await new Promise((r) => setTimeout(r, 20));
    expect(observedSignal).toBeDefined();
    expect(observedSignal?.aborted).toBe(false);

    await stream.close();
    expect(observedSignal?.aborted).toBe(true);
    expect(cancelCalled).toBe(true);

    // JSON body read honors caller abort even after headers arrive
    const abortController = new AbortController();
    const slowJsonFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const response = new Response("", { status: 200, headers: { "Content-Type": "application/json" } });
      response.text = () =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        });
      return response;
    });
    const transport = createHttpTransport({
      baseUrl: "https://json.test",
      fetch: slowJsonFetch as unknown as typeof fetch,
      retries: 0,
    });
    const pending = transport.json("/slow", { signal: abortController.signal, timeoutMs: 5_000 });
    await new Promise((r) => setTimeout(r, 10));
    abortController.abort();
    await expect(pending).rejects.toThrow(HonuaAbortError);

    // JSON body read also enforces timeoutMs during body consumption
    const timeoutTransport = createHttpTransport({
      baseUrl: "https://json.test",
      fetch: slowJsonFetch as unknown as typeof fetch,
      retries: 0,
    });
    await expect(timeoutTransport.json("/slow", { timeoutMs: 25 })).rejects.toThrow(HonuaTimeoutError);
  });

  it("retains offline batches in queue and storage when applyEdits returns committed: false", async () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    const client = createHonua({ fetch: vi.fn() as unknown as typeof fetch });
    const src = await client.open({
      type: "memory",
      id: "assets",
      features: [{ type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: {} }],
    });

    const queue = createOfflineQueue({ storage, storageKey: "test:queue" });
    const failingBatch = queue.enqueue("assets", {
      updates: [{ type: "Feature", id: 999, geometry: { type: "Point", coordinates: [1, 1] }, properties: {} }],
    });
    const secondBatch = queue.enqueue("assets", {
      adds: [{ type: "Feature", id: 2, geometry: { type: "Point", coordinates: [2, 2] }, properties: {} }],
    });

    const replayResults = await queue.replay(src);
    expect(replayResults).toHaveLength(1);
    expect(replayResults[0].batchId).toBe(failingBatch.id);
    expect(replayResults[0].result.committed).toBe(false);

    // Both batches must remain persisted in memory and storage
    expect(queue.size()).toBe(2);
    expect(queue.pending().map((b) => b.id)).toEqual([failingBatch.id, secondBatch.id]);
    expect(JSON.parse(store.get("test:queue") ?? "[]")).toHaveLength(2);

    // Removing the broken batch allows the second batch to replay cleanly
    expect(queue.remove(failingBatch.id)).toBe(true);
    const secondReplay = await queue.replay(src);
    expect(secondReplay).toHaveLength(1);
    expect(secondReplay[0].result.committed).toBe(true);
    expect(queue.size()).toBe(0);
    expect(store.has("test:queue")).toBe(false);
  });

  it("counts all matching remote features across paginated pages and server total counts", async () => {
    // Case 1: paginated server without total count field
    const pagedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (offset === 0) {
        return new Response(
          JSON.stringify({
            type: "FeatureCollection",
            features: [
              { type: "Feature", id: 1, geometry: null, properties: {} },
              { type: "Feature", id: 2, geometry: null, properties: {} },
            ],
            truncated: true,
            nextOffset: 2,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (offset === 2) {
        return new Response(
          JSON.stringify({
            type: "FeatureCollection",
            features: [
              { type: "Feature", id: 3, geometry: null, properties: {} },
              { type: "Feature", id: 4, geometry: null, properties: {} },
            ],
            truncated: true,
            nextOffset: 4,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          type: "FeatureCollection",
          features: [{ type: "Feature", id: 5, geometry: null, properties: {} }],
          truncated: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const pagedClient = createHonua({ baseUrl: "https://api.test", fetch: pagedFetch as unknown as typeof fetch });
    const pagedSrc = pagedClient.layer("parcels", 0, { protocol: "honua" });
    expect(await pagedSrc.count()).toBe(5);
    expect(pagedFetch).toHaveBeenCalledTimes(3);

    // Case 2: server reports numberMatched on the first page
    const matchedFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          type: "FeatureCollection",
          numberMatched: 42,
          features: [{ type: "Feature", id: 1, geometry: null, properties: {} }],
          truncated: true,
          nextOffset: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const ogcClient = createHonua({ baseUrl: "https://ogc.test", fetch: matchedFetch as unknown as typeof fetch });
    const ogcSrc = await ogcClient.open("https://ogc.test/collections/buildings", { protocol: "ogc" });
    expect(await ogcSrc.count()).toBe(42);
    expect(matchedFetch).toHaveBeenCalledTimes(1);
  });
});
