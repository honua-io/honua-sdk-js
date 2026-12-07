import { vi } from "vitest";

import { createDataset } from "../../src/contract/source.js";
import { PROTOCOL_DEFAULT_CAPABILITIES } from "../../src/contract/types.js";
import { createWidgetSource } from "../../src/contract/widget-source.js";
import { HonuaClient } from "../../src/core/client.js";
import type { StudioCapabilityManifest } from "../../src/studio/capability-manifest.js";

/**
 * Recorded answers of `POST /ogc/features/collections/0/aggregate`, as the server's own aggregate tests expect them
 * over its seed layer: objectids 1-5, category `test` (1, 3, 5) or `sample` (2, 4).
 */
export const RECORDED_FIGURES: Readonly<Record<string, unknown>> = {
  count: { kind: "count", status: "ok", value: 5 },
  "sum:objectid": { kind: "sum", status: "ok", value: 15 },
  "mean:objectid": { kind: "mean", status: "ok", value: 3 },
  "min:objectid": { kind: "min", status: "ok", value: 1 },
  "max:objectid": { kind: "max", status: "ok", value: 5 },
  "grouped-count:category:count-desc": {
    kind: "grouped-count",
    status: "ok",
    groups: [
      { value: "test", count: 3 },
      { value: "sample", count: 2 },
    ],
  },
  "grouped-count:category:value-asc": {
    kind: "grouped-count",
    status: "ok",
    groups: [
      { value: "sample", count: 2 },
      { value: "test", count: 3 },
    ],
  },
  "histogram:objectid": {
    kind: "histogram",
    status: "ok",
    bins: [
      { min: 1, max: 3, count: 2 },
      { min: 3, max: 5, count: 3 },
    ],
  },
  "sum:name": {
    kind: "sum",
    status: "error",
    error: { code: "field-type-unsupported", message: "sum needs a numeric field; name is text." },
  },
  "min:no_such_field": {
    kind: "min",
    status: "error",
    error: { code: "field-not-found", message: "The collection has no field no_such_field." },
  },
};

/** The seed layer's features, for figures that read `/items` instead of the aggregate route. */
const SEED_ITEMS = {
  type: "FeatureCollection",
  numberMatched: 5,
  features: [1, 2, 3, 4, 5].map((objectid) => ({
    type: "Feature",
    id: objectid,
    properties: { objectid, category: objectid % 2 === 1 ? "test" : "sample" },
    geometry: null,
  })),
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

interface WireFigure {
  readonly kind: string;
  readonly field?: string;
  readonly orderBy?: string;
}

function recordedKey({ kind, field, orderBy }: WireFigure): string {
  if (kind === "count") return kind;
  if (kind === "grouped-count") return `${kind}:${field}:${orderBy ?? "count-desc"}`;
  return `${kind}:${field}`;
}

export interface AggregateCall {
  readonly url: URL;
  readonly figures: Readonly<Record<string, WireFigure & Record<string, unknown>>>;
}

/** An OGC API Features source whose aggregate route answers every figure from the recorded responses, or an override. */
export function aggregateFixture(answerOverrides: Readonly<Record<string, unknown>> = {}) {
  const recorded = { ...RECORDED_FIGURES, ...answerOverrides };
  const calls: AggregateCall[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/items")) return jsonResponse(SEED_ITEMS);
    const { figures } = JSON.parse(String(init?.body)) as { figures: AggregateCall["figures"] };
    calls.push({ url, figures });
    const answers = Object.fromEntries(
      Object.entries(figures).map(([name, figure]) => [name, recorded[recordedKey(figure)]]),
    );
    return jsonResponse({ figures: answers });
  });
  const client = new HonuaClient({ baseUrl: "https://gis.example.test", fetchFn });
  const dataset = createDataset({
    id: "seed",
    client,
    sources: [
      {
        id: "layer-0",
        protocol: "ogc-features",
        locator: { url: "https://gis.example.test", collectionId: "0" },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
      },
    ],
  });
  const widgets = createWidgetSource(dataset.source("layer-0")!);
  return { widgets, calls, fetchFn };
}

const AGGREGATE_CAPABILITY = {
  id: "query.aggregate",
  category: "query",
  lifecycle: "ga",
  optInRequired: false,
  supported: true,
};

export function aggregateManifest(analysis: Record<string, number> = {}): StudioCapabilityManifest {
  return {
    schemaVersion: "honua.capability_manifest.v1",
    capabilities: [{ ...AGGREGATE_CAPABILITY, available: true }],
    limits: {
      analysis: { maxAggregateFigures: 20, maxAggregateGroups: 1000, maxAggregateHistogramBins: 200, ...analysis },
    },
  };
}

/** A manifest that lists the aggregate route as supported but unavailable, for example without PostGIS. */
export function manifestWithoutAggregate(): StudioCapabilityManifest {
  return {
    schemaVersion: "honua.capability_manifest.v1",
    capabilities: [{ ...AGGREGATE_CAPABILITY, available: false }],
  };
}
