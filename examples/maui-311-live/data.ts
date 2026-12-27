import type { HonuaSource } from "@honua/sdk";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type StatusLabel = "Urgent" | "Needs attention" | "OK";
export type Tone = "pending" | "ok" | "warn" | "error";

export interface InspectionProperties extends Record<string, unknown> {
  id?: string | number;
  name: string;
  category: string;
  category_label: string;
  status: string;
  status_label: StatusLabel;
  severity_rank: number;
  action_needed: number;
  reported_at?: string | null;
  reported_date: string;
  reported_ts: number;
  note: string;
}

export interface DoorSpec {
  readonly id: DoorId;
  readonly label: string;
  readonly url: string;
  readonly inspectUrl: string;
}

export interface DoorLoadResult {
  readonly id: DoorId;
  readonly label: string;
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly totalCount: number | null;
  readonly durationMs: number;
  readonly requests: number;
  readonly protocol: string;
}

export interface EnrichedInspectionData {
  readonly features: Feature<Geometry | null, InspectionProperties>[];
  readonly nullGeomCount: number;
  readonly urgentCount: number;
  readonly attentionCount: number;
  readonly minTs: number | null;
  readonly maxTs: number | null;
}

export interface ReadPagesOptions {
  readonly door: DoorSpec;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

type QueryPage = Awaited<ReturnType<HonuaSource<Record<string, unknown>>["query"]>>;

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER = "maui-inspections";
const PAGE_SIZE = 200;
const MAX_PAGES = 20;

const STATUS_COLORS_LIGHT: Record<StatusLabel, string> = {
  Urgent: "#b42318",
  "Needs attention": "#a85d0a",
  OK: "#147a4f",
};

const STATUS_COLORS_DARK: Record<StatusLabel, string> = {
  Urgent: "#f97066",
  "Needs attention": "#f5b942",
  OK: "#34d399",
};

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function statusColorsFor(theme: string | null): Record<StatusLabel, string> {
  return theme === "dark" ? STATUS_COLORS_DARK : STATUS_COLORS_LIGHT;
}

export function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    // Fall back to default server if ?server= is malformed.
  }
  return DEFAULT_SERVER;
}

export function buildDoors(server: string): readonly DoorSpec[] {
  return [
    {
      id: "ogc",
      label: "OGC API Features",
      url: `${server}/ogc/features/collections/${LAYER}`,
      inspectUrl: `${server}/ogc/features/collections/${LAYER}/items?limit=10`,
    },
    {
      id: "geoservices",
      label: "GeoServices REST",
      url: `${server}/rest/services/${LAYER}/FeatureServer/12`,
      inspectUrl: `${server}/rest/services/${LAYER}/FeatureServer/12?f=json`,
    },
  ];
}

export function formatReportDate(timestamp: number): string {
  return DATE_FMT.format(new Date(timestamp));
}

export function statusToneKey(label: string): "urgent" | "attention" | "ok" {
  if (label === "Urgent") return "urgent";
  if (label === "Needs attention") return "attention";
  return "ok";
}

export function compareInspectionsByPriority(
  a: Feature<Geometry | null, GeoJsonProperties>,
  b: Feature<Geometry | null, GeoJsonProperties>,
): number {
  const pa = (a.properties ?? {}) as Partial<InspectionProperties>;
  const pb = (b.properties ?? {}) as Partial<InspectionProperties>;
  const rankDiff = (pa.severity_rank ?? 2) - (pb.severity_rank ?? 2);
  if (rankDiff !== 0) return rankDiff;
  return (pb.reported_ts ?? 0) - (pa.reported_ts ?? 0);
}

function classifyStatus(raw: unknown): { label: StatusLabel; rank: number; actionNeeded: number } {
  const code = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (code === "urgent") return { label: "Urgent", rank: 0, actionNeeded: 1 };
  if (code === "needs_attention") return { label: "Needs attention", rank: 1, actionNeeded: 1 };
  return { label: "OK", rank: 2, actionNeeded: 0 };
}

function formatCategory(raw: unknown): string {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!value) return "Other";
  return value.replaceAll("_", " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function parseReportedDate(raw: unknown): { label: string; ts: number } {
  if (raw === null || raw === undefined || raw === "") return { label: "—", ts: 0 };
  const date = typeof raw === "number" ? new Date(raw) : new Date(String(raw));
  if (Number.isNaN(date.getTime())) return { label: String(raw), ts: 0 };
  return { label: DATE_FMT.format(date), ts: date.getTime() };
}

function enrichFeature(feature: Feature<Geometry | null, Record<string, unknown>>): {
  feature: Feature<Geometry | null, InspectionProperties>;
  statusLabel: StatusLabel;
  reportedTs: number;
} {
  const props = feature.properties ?? {};
  const status = classifyStatus(props.status);
  const reported = parseReportedDate(props.reported_at);
  const name = String(props.name ?? `Site ${props.id ?? "—"}`).trim() || "Unnamed site";
  const category = String(props.category ?? "other").trim() || "other";
  const note = String(props.note ?? "No inspection note recorded.").trim() || "No inspection note recorded.";
  return {
    statusLabel: status.label,
    reportedTs: reported.ts,
    feature: {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        name,
        category,
        category_label: formatCategory(category),
        status: String(props.status ?? "ok"),
        status_label: status.label,
        severity_rank: status.rank,
        action_needed: status.actionNeeded,
        reported_at: props.reported_at ? String(props.reported_at) : null,
        reported_date: reported.label,
        reported_ts: reported.ts,
        note,
      },
    },
  };
}

export function enrichFeatures(
  rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[],
): EnrichedInspectionData {
  let nullGeomCount = 0;
  let urgentCount = 0;
  let attentionCount = 0;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;

  const features = rawFeatures.map((raw) => {
    if (!raw.geometry) nullGeomCount += 1;
    const { feature, statusLabel, reportedTs } = enrichFeature(raw);
    if (statusLabel === "Urgent") urgentCount += 1;
    if (statusLabel === "Needs attention") attentionCount += 1;
    if (reportedTs > 0) {
      minTs = Math.min(minTs, reportedTs);
      maxTs = Math.max(maxTs, reportedTs);
    }
    return feature;
  });

  return {
    features,
    nullGeomCount,
    urgentCount,
    attentionCount,
    minTs: Number.isFinite(minTs) ? minTs : null,
    maxTs: Number.isFinite(maxTs) ? maxTs : null,
  };
}

async function fetchNextPage(
  source: HonuaSource<Record<string, unknown>>,
  page: QueryPage,
  signal: AbortSignal,
): Promise<QueryPage | null> {
  if (page.nextPage) return page.nextPage();
  if (page.nextOffset !== undefined) {
    return source.query({ limit: PAGE_SIZE, offset: page.nextOffset }, { signal });
  }
  return null;
}

export async function readAllPages(
  source: HonuaSource<Record<string, unknown>>,
  options: ReadPagesOptions,
): Promise<DoorLoadResult> {
  const { door, signal, onProgress } = options;
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;

  const countPromise = source.count(undefined, { signal }).catch(() => null);
  let page: QueryPage | null = await source.query({ limit: PAGE_SIZE, offset: 0 }, { signal });
  while (page && requests < MAX_PAGES) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    page = await fetchNextPage(source, page, signal);
  }

  return {
    id: door.id,
    label: door.label,
    features,
    totalCount: await countPromise,
    durationMs,
    requests,
    protocol,
  };
}

export function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} reports`
        : `${loaded} of ${result.totalCount.toLocaleString()} reports`
      : `${loaded} reports`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
