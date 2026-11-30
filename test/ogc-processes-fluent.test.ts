import { expect, test } from "vitest";

import type { IJobRun, JobResultsOptions } from "../src/contract/jobs.js";
import { createOgcProcessChain, runFluentBuffer } from "../src/core/ogc-processes-fluent.js";
import {
  ArtifactReference,
  CrsReference,
  HonuaClient,
  LayerDestination,
  LayerReference,
  LayerSelection,
  OGC_PROCESS_IDS,
  encodeGeoJsonDataUri,
  parseCommittedSinkReceipt,
} from "../src/honua.js";

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: Record<string, unknown>;
}

const SAMPLE_FC = {
  type: "FeatureCollection" as const,
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.85, 21.3] }, properties: { zone: "A" } }],
};

const CLIP_FC = {
  type: "FeatureCollection" as const,
  features: [
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-158, 21],
            [-157, 21],
            [-157, 22],
            [-158, 22],
            [-158, 21],
          ],
        ],
      },
      properties: {},
    },
  ],
};

function makeProcessesHarness(responses: ReadonlyArray<Record<string, unknown>>) {
  const calls: RecordedCall[] = [];
  let cursor = 0;
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, method: init?.method ?? "GET", headers, body });
    const payload = responses[cursor] ?? { result: { href: `honua-feature-stream:step-${cursor + 1}` } };
    cursor += 1;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const client = new HonuaClient({ baseUrl: "https://honua.example", fetchFn });
  return { gp: client.ogcProcesses(), calls };
}

test("ogc-processes fluent: validates CrsReference, LayerSelection, ArtifactReference, and LayerReference", () => {
  const crs = CrsReference.fromEpsg(3857);
  expect(crs.code).toBe("EPSG:3857");
  expect(crs.toSridString()).toBe("3857");
  expect(crs.equals(CrsReference.fromCode("epsg:3857"))).toBe(true);
  expect(() => new CrsReference({ srid: 4326, authorityCode: "EPSG:3857" })).toThrow(/conflicts/);

  const selection = new LayerSelection({
    where: "status = 'open'",
    objectIds: [1, 2, 3],
    bbox: [-158, 21, -157, 22],
    outFields: ["OBJECTID", "NAME"],
  });
  expect(selection.toInputs()).toEqual({
    where: "status = 'open'",
    objectIds: "1,2,3",
    bbox: "-158,21,-157,22",
    outFields: "OBJECTID,NAME",
  });
  expect(() => new LayerSelection({ bbox: [0, 0, 1, 1], geometry: { x: 0, y: 0 } })).toThrow(/not both/);

  const ref = LayerReference.fromCatalogLayer(7, { selection, outputCrs: crs });
  expect(ref.toInputs()).toMatchObject({ layerId: "7", outSrid: "3857", where: "status = 'open'" });

  const artifact = ArtifactReference.fromResults({
    out: { href: "honua-feature-stream:abc-123", kind: "FeatureLayer" },
  });
  expect(artifact.isFeatureStream).toBe(true);
  expect(artifact.isDataUri).toBe(false);
});

test("ogc-processes fluent: validates LayerDestination and parses committed sink receipts", () => {
  const dest = new LayerDestination({
    layer: "buffered_parcels",
    targetSrid: 3857,
    loadMode: "upsert",
    keyFields: ["parcel_id"],
    schema: "analytics",
  });
  expect(dest.toInputs()).toEqual({
    layer: "buffered_parcels",
    targetSrid: "3857",
    loadMode: "upsert",
    schema: "analytics",
    geometryColumn: "geom",
    keyFields: "parcel_id",
  });
  expect(() => new LayerDestination({ layer: "bad-name!", targetSrid: 4326 })).toThrow(/layer/);
  expect(() => new LayerDestination({ layer: "valid", targetSrid: 4326, loadMode: "upsert" })).toThrow(/keyFields/);

  const rawReceipt = {
    processId: OGC_PROCESS_IDS.persist,
    committed: true,
    schema: "public",
    layer: "parcels_out",
    loadMode: "replace",
    featuresWritten: 42,
    featuresRejected: 0,
  };
  expect(parseCommittedSinkReceipt({ receipt: { value: rawReceipt } })).toMatchObject({
    committed: true,
    layer: "parcels_out",
    featuresWritten: 42,
  });
  const encoded = `data:application/json;base64,${btoa(JSON.stringify(rawReceipt))}`;
  expect(parseCommittedSinkReceipt({ receipt: { href: encoded } })).toMatchObject({
    committed: true,
    layer: "parcels_out",
    loadMode: "replace",
  });
});

test("ogc-processes fluent: executes buffer, clip, and dissolve with typed wire inputs", async () => {
  const { gp, calls } = makeProcessesHarness([
    { result: { href: "honua-feature-stream:buf" } },
    { result: { href: "honua-feature-stream:clp" } },
    { result: { href: "honua-feature-stream:dis" } },
  ]);

  const buffered = await gp.buffer(SAMPLE_FC, 250, {
    unit: "meters",
    dissolve: true,
    groupByFields: ["zone"],
    execution: { idempotencyKey: "buf-key-1" },
  });
  expect(calls[0]?.url).toContain(`/processes/${OGC_PROCESS_IDS.buffer}/execution`);
  expect(calls[0]?.headers.get("Idempotency-Key")).toBe("buf-key-1");
  expect(calls[0]?.body.inputs).toMatchObject({
    distance: "250",
    unit: "meters",
    dissolve: "true",
    groupByFields: "zone",
  });

  const clipped = await gp.clip(buffered, CLIP_FC);
  expect(calls[1]?.url).toContain(`/processes/${OGC_PROCESS_IDS.clip}/execution`);
  expect(calls[1]?.body.inputs).toEqual({
    input: "honua-feature-stream:buf",
    clip: encodeGeoJsonDataUri(CLIP_FC),
  });

  await gp.dissolve(clipped, { fields: ["zone"] });
  expect(calls[2]?.url).toContain(`/processes/${OGC_PROCESS_IDS.dissolve}/execution`);
  expect(calls[2]?.body.inputs).toMatchObject({ distance: "0", dissolve: "true", groupByFields: "zone" });
});

test("ogc-processes fluent: executes intersect, union, erase, inline clip, and persistLayer", async () => {
  const sinkPayload = {
    processId: OGC_PROCESS_IDS.persist,
    committed: true,
    layer: "final_zones",
    loadMode: "replace",
    featuresWritten: 3,
  };
  const { gp, calls } = makeProcessesHarness([
    { result: { href: "honua-feature-stream:int" } },
    { result: { href: "honua-feature-stream:uni" } },
    { result: { href: "honua-feature-stream:era" } },
    { result: { href: "honua-feature-stream:inline-clp" } },
    { receipt: { value: sinkPayload } },
  ]);

  const seed = { result: { href: "honua-feature-stream:dis" } };
  const overlayUri = encodeGeoJsonDataUri(CLIP_FC);
  await gp.intersect(seed, CLIP_FC);
  await gp.union(seed, CLIP_FC);
  await gp.erase(seed, CLIP_FC);
  await gp.clip(SAMPLE_FC, CLIP_FC);

  expect(calls[0]?.body.inputs).toEqual({ input: "honua-feature-stream:dis", overlay: overlayUri });
  expect(calls[1]?.body.inputs).toEqual({ input: "honua-feature-stream:dis", overlay: overlayUri });
  expect(calls[2]?.body.inputs).toEqual({ input: "honua-feature-stream:dis", erase: overlayUri });
  expect(calls[3]?.body.inputs).toEqual({ input: encodeGeoJsonDataUri(SAMPLE_FC), clip: overlayUri });

  const persisted = await gp.persistLayer(seed, { layer: "final_zones", targetSrid: 4326, loadMode: "replace" });
  expect(calls[4]?.body.inputs).toMatchObject({
    input: "honua-feature-stream:dis",
    layer: "final_zones",
    targetSrid: "4326",
    loadMode: "replace",
  });
  expect(persisted.sinkReceipt).toMatchObject({ committed: true, layer: "final_zones", featuresWritten: 3 });
});

const SINK_RECEIPT_APPEND = {
  processId: OGC_PROCESS_IDS.persist,
  committed: true,
  layer: "parcel_buffers",
  loadMode: "append",
  featuresWritten: 12,
};

test("ogc-processes fluent: runs immutable chains with per-step idempotency keys and erase wire key", async () => {
  const { gp, calls } = makeProcessesHarness([
    { result: { href: "honua-feature-stream:step-1" } },
    { result: { href: "honua-feature-stream:step-2" } },
    { result: { href: "honua-feature-stream:step-3" } },
    { result: { href: "honua-feature-stream:step-4" } },
    { receipt: { value: SINK_RECEIPT_APPEND } },
  ]);

  const crs = CrsReference.fromEpsg(3857);
  const base = gp.chain(LayerReference.fromGeoJson(SAMPLE_FC, { crs }), { idempotencyPrefix: "run-42" });
  const pipeline = base
    .buffer(100)
    .clip(CLIP_FC)
    .erase(CLIP_FC)
    .dissolve({ fields: ["zone"], execution: { idempotencyKey: "custom-dissolve-key" } })
    .persist("parcel_buffers");

  await expect(base.run()).rejects.toThrow(/no steps/);
  const outcome = await pipeline.run();

  expect(outcome.steps).toHaveLength(5);
  expect(outcome.sinkReceipt).toMatchObject({ committed: true, layer: "parcel_buffers", featuresWritten: 12 });
  expect(calls.map((call) => call.headers.get("Idempotency-Key"))).toEqual([
    "run-42-1-buffer",
    "run-42-2-clip",
    "run-42-3-erase",
    "custom-dissolve-key",
    "run-42-5-persist",
  ]);
  expect(calls[2]?.body.inputs).toMatchObject({
    input: "honua-feature-stream:step-2",
    erase: encodeGeoJsonDataUri(CLIP_FC),
    sourceCrs: "EPSG:3857",
  });
  expect(calls[4]?.body.inputs).toMatchObject({ layer: "parcel_buffers", targetSrid: "3857" });
});

test("ogc-processes fluent: skips layer conversion after final non-layer step and validates chain conflicts", async () => {
  const { gp, calls } = makeProcessesHarness([
    { result: { href: "honua-feature-stream:step-1" } },
    { count: { value: 42 } },
  ]);

  const outcome = await gp.chain(SAMPLE_FC).clip(CLIP_FC).step("metrics.count", { field: "zone" }).run();
  expect(calls[0]?.body.inputs).toEqual({
    input: encodeGeoJsonDataUri(SAMPLE_FC),
    clip: encodeGeoJsonDataUri(CLIP_FC),
  });
  expect(outcome.results).toEqual({ count: { value: 42 } });

  expect(() =>
    gp.chain(LayerReference.fromGeoJson(SAMPLE_FC, { crs: CrsReference.fromEpsg(4326) }), {
      crs: CrsReference.fromEpsg(3857),
    }),
  ).toThrow(/conflicts/);
  expect(() => gp.chain(SAMPLE_FC, { idempotencyPrefix: "prefix", execution: { idempotencyKey: "explicit" } })).toThrow(
    /not both/,
  );
});

test("ogc-processes fluent: forwards execution.signal to job.results polling with pollOptions.signal precedence", async () => {
  const observedPollSignals: Array<AbortSignal | undefined> = [];
  const fakeRunner = {
    async execute<T>(): Promise<IJobRun<T>> {
      return {
        id: "job-1",
        type: OGC_PROCESS_IDS.buffer,
        status: "running",
        progress: undefined,
        poll: async () => ({ status: "successful", result: { outputs: {} as Record<string, T> } }),
        watch: () => () => {},
        cancel: async () => "dismissed",
        async results(options?: JobResultsOptions) {
          observedPollSignals.push(options?.signal);
          return { outputs: { count: { value: 1 } } as unknown as Record<string, T> };
        },
      };
    },
  };

  const execAbort = new AbortController();
  const pollAbort = new AbortController();
  await runFluentBuffer(fakeRunner, SAMPLE_FC, { distance: 10, options: { execution: { signal: execAbort.signal } } });
  await createOgcProcessChain(fakeRunner, SAMPLE_FC, {
    execution: { signal: execAbort.signal, pollOptions: { signal: pollAbort.signal } },
  })
    .buffer(10)
    .run();

  expect(observedPollSignals).toEqual([execAbort.signal, pollAbort.signal]);
});
