import { createHonua } from "@honua/sdk";
import type { Feature, Geometry } from "geojson";
import { type DemoSpec, buildDoorUrls, normalizePreviewFeatures } from "./catalog.js";

export type DoorTone = "pending" | "ok" | "warn" | "error";

export interface ProtocolCheck {
  readonly ok: boolean;
  readonly count: number | null;
  readonly durationMs: number;
  readonly error?: string;
}

export interface DemoProbeResult {
  readonly demoId: string;
  readonly ogc: ProtocolCheck;
  readonly geoservices: ProtocolCheck;
  readonly tone: DoorTone;
  readonly matchedCount: number | null;
  readonly summary: string;
}

export interface PreviewLoadResult {
  readonly demoId: string;
  readonly features: Feature<Geometry, Record<string, unknown>>[];
  readonly protocolLabel: string;
  readonly durationMs: number;
  readonly fallbackNotice?: string;
}

interface SliceRequest {
  readonly honua: ReturnType<typeof createHonua>;
  readonly url: string;
  readonly demo: DemoSpec;
  readonly signal: AbortSignal;
}

function formatErr(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err ?? "Request failed");
}

async function countEndpoint(
  honua: ReturnType<typeof createHonua>,
  url: string,
  signal: AbortSignal,
): Promise<ProtocolCheck> {
  const started = performance.now();
  try {
    const source = await honua.open<Record<string, unknown>>(url, { signal });
    const count = await source.count(undefined, { signal });
    return { ok: true, count, durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      ok: false,
      count: null,
      durationMs: Math.round(performance.now() - started),
      error: formatErr(err),
    };
  }
}

function summarizeProbe(
  ogc: ProtocolCheck,
  geo: ProtocolCheck,
): Pick<DemoProbeResult, "tone" | "matchedCount" | "summary"> {
  if (ogc.ok && geo.ok) {
    const equal = ogc.count !== null && ogc.count === geo.count;
    return {
      tone: equal ? "ok" : "warn",
      matchedCount: ogc.count ?? geo.count,
      summary: equal ? "Verified match" : "Count drift",
    };
  }
  if (ogc.ok || geo.ok) {
    return {
      tone: "warn",
      matchedCount: ogc.count ?? geo.count,
      summary: ogc.ok ? "OGC only" : "GeoServices fallback",
    };
  }
  return { tone: "error", matchedCount: null, summary: "Unreachable" };
}

export async function probeDemoEndpoints(
  server: string,
  demo: DemoSpec,
  signal: AbortSignal,
): Promise<DemoProbeResult> {
  const honua = createHonua({ baseUrl: server });
  const doors = buildDoorUrls(server, demo);
  try {
    const [ogc, geoservices] = await Promise.all([
      countEndpoint(honua, doors.ogcUrl, signal),
      countEndpoint(honua, doors.geoUrl, signal),
    ]);
    return { demoId: demo.id, ogc, geoservices, ...summarizeProbe(ogc, geoservices) };
  } finally {
    await honua.dispose();
  }
}

async function readPreviewSlice(req: SliceRequest) {
  const started = performance.now();
  const source = await req.honua.open<Record<string, unknown>>(req.url, { signal: req.signal });
  const page = await source.query(
    { bbox: req.demo.previewBBox, limit: req.demo.previewLimit, offset: 0 },
    { signal: req.signal },
  );
  return {
    features: normalizePreviewFeatures(req.demo, page.features),
    durationMs: Math.round(performance.now() - started),
  };
}

export async function loadDemoPreview(server: string, demo: DemoSpec, signal: AbortSignal): Promise<PreviewLoadResult> {
  const honua = createHonua({ baseUrl: server });
  const doors = buildDoorUrls(server, demo);
  try {
    try {
      const ogc = await readPreviewSlice({ honua, url: doors.ogcUrl, demo, signal });
      return { demoId: demo.id, features: ogc.features, protocolLabel: "OGC API Features", durationMs: ogc.durationMs };
    } catch (ogcError) {
      if (signal.aborted) throw ogcError;
      const geo = await readPreviewSlice({ honua, url: doors.geoUrl, demo, signal });
      return {
        demoId: demo.id,
        features: geo.features,
        protocolLabel: "GeoServices REST",
        durationMs: geo.durationMs,
        fallbackNotice: `OGC preview unavailable (${formatErr(ogcError)}); served via GeoServices REST.`,
      };
    }
  } finally {
    await honua.dispose();
  }
}
