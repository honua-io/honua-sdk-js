import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type StatusLabel = "Urgent" | "Needs attention" | "OK";
type Tone = "pending" | "ok" | "warn" | "error";

interface InspectionProperties extends Record<string, unknown> {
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

interface DoorSpec {
  readonly id: DoorId;
  readonly label: string;
  readonly url: string;
  readonly inspectUrl: string;
}

interface DoorLoadResult {
  readonly id: DoorId;
  readonly label: string;
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly totalCount: number | null;
  readonly durationMs: number;
  readonly requests: number;
  readonly protocol: string;
}

const DEFAULT_SERVER = "https://demo.honua.io";
const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const LAYER = "maui-inspections";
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

const DOORS: readonly DoorSpec[] = [
  {
    id: "ogc",
    label: "OGC API Features",
    url: `${SERVER}/ogc/features/collections/${LAYER}`,
    inspectUrl: `${SERVER}/ogc/features/collections/${LAYER}/items?limit=10`,
  },
  {
    id: "geoservices",
    label: "GeoServices REST",
    url: `${SERVER}/rest/services/${LAYER}/FeatureServer/12`,
    inspectUrl: `${SERVER}/rest/services/${LAYER}/FeatureServer/12?f=json`,
  },
];

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

let activeRunId = 0;

function statusColorsFor(theme: string | null): Record<StatusLabel, string> {
  return theme === "dark" ? STATUS_COLORS_DARK : STATUS_COLORS_LIGHT;
}

function normalizeServerUrl(raw: string | null): string {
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

function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, InspectionProperties>[];
  nullGeomCount: number;
  urgentCount: number;
  attentionCount: number;
  minTs: number | null;
  maxTs: number | null;
} {
  let nullGeomCount = 0;
  let urgentCount = 0;
  let attentionCount = 0;
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;

    const status = classifyStatus(props.status);
    if (status.label === "Urgent") urgentCount += 1;
    if (status.label === "Needs attention") attentionCount += 1;

    const reported = parseReportedDate(props.reported_at);
    if (reported.ts > 0) {
      minTs = Math.min(minTs, reported.ts);
      maxTs = Math.max(maxTs, reported.ts);
    }

    const name = String(props.name ?? `Site ${props.id ?? "—"}`).trim() || "Unnamed site";
    const category = String(props.category ?? "other").trim() || "other";
    const note = String(props.note ?? "No inspection note recorded.").trim() || "No inspection note recorded.";

    return {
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
    };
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

async function readAllPages(
  source: HonuaSource<Record<string, unknown>>,
  door: DoorSpec,
  signal: AbortSignal,
  onProgress: (loaded: number, page: number) => void,
): Promise<DoorLoadResult> {
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;

  const countPromise = source.count(undefined, { signal }).catch(() => null);

  let page = await source.query({ limit: PAGE_SIZE, offset: 0 }, { signal });
  while (requests < MAX_PAGES) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (page.nextPage) {
      page = await page.nextPage();
    } else if (page.nextOffset !== undefined) {
      page = await source.query({ limit: PAGE_SIZE, offset: page.nextOffset }, { signal });
    } else {
      break;
    }
  }

  const totalCount = await countPromise;
  return {
    id: door.id,
    label: door.label,
    features,
    totalCount,
    durationMs,
    requests,
    protocol,
  };
}

function setDoorState(id: DoorId, badge: string, tone: Tone, metrics: string, sub?: string): void {
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${id}"]`);
  if (badgeEl) {
    badgeEl.textContent = badge;
    badgeEl.dataset.tone = tone;
  }
  if (metricsEl) {
    metricsEl.replaceChildren();
    if (sub) {
      const main = document.createElement("span");
      main.textContent = metrics;
      const detail = document.createElement("span");
      detail.className = "door-metrics-sub";
      detail.textContent = sub;
      metricsEl.append(main, detail);
    } else {
      metricsEl.textContent = metrics;
    }
  }
}

function setVerificationState(tone: Tone, text: string): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  if (banner) banner.dataset.tone = tone;
  if (label) label.textContent = text;
  if (topDot) topDot.dataset.tone = tone;
}

function setLoadingDetail(title: string, detail: string): void {
  const titleEl = document.querySelector<HTMLElement>("[data-loading-title]");
  const detailEl = document.querySelector<HTMLElement>("[data-loading-detail]");
  if (titleEl) titleEl.textContent = title;
  if (detailEl) detailEl.textContent = detail;
}

function formatDoorMetrics(result: DoorLoadResult): [string, string] {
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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function syncServerLinks(): void {
  const host = new URL(SERVER).host;
  const serverLink = document.querySelector<HTMLAnchorElement>("[data-server-link]");
  if (serverLink) {
    serverLink.href = SERVER;
    serverLink.textContent = host;
  }
  for (const door of DOORS) {
    const link = document.querySelector<HTMLAnchorElement>(`[data-door-link="${door.id}"]`);
    if (link) link.href = door.inspectUrl;
  }
  const errorLink = document.querySelector<HTMLAnchorElement>("[data-error-link]");
  if (errorLink) errorLink.href = DOORS[0].inspectUrl;
}

function statusToneKey(label: string): "urgent" | "attention" | "ok" {
  if (label === "Urgent") return "urgent";
  if (label === "Needs attention") return "attention";
  return "ok";
}

function renderPriorityQueue(exploration: HonuaExplorationElement): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-queue-list]");
  const countEl = document.querySelector<HTMLElement>("[data-queue-count]");
  if (!listEl || !countEl) return;

  const snapshot = exploration.context.getSnapshot();
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  visible.sort((a, b) => {
    const pa = (a.properties ?? {}) as Partial<InspectionProperties>;
    const pb = (b.properties ?? {}) as Partial<InspectionProperties>;
    const rankDiff = (pa.severity_rank ?? 2) - (pb.severity_rank ?? 2);
    if (rankDiff !== 0) return rankDiff;
    return (pb.reported_ts ?? 0) - (pa.reported_ts ?? 0);
  });

  countEl.textContent = visible.length.toLocaleString();
  listEl.replaceChildren();

  if (snapshot.loading) {
    const li = document.createElement("li");
    li.className = "queue-empty";
    li.textContent = "Loading live inspection reports…";
    listEl.append(li);
    return;
  }

  if (visible.length === 0) {
    const li = document.createElement("li");
    li.className = "queue-empty";
    li.textContent = "No inspections match the current filters or map view.";
    listEl.append(li);
    return;
  }

  const selectedId = snapshot.selectedFeature?.properties?.id;

  for (const feature of visible.slice(0, 12)) {
    const props = (feature.properties ?? {}) as Partial<InspectionProperties>;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "queue-item";
    if (selectedId !== undefined && props.id === selectedId) {
      btn.setAttribute("aria-current", "true");
    }

    const head = document.createElement("div");
    head.className = "queue-item-head";

    const dot = document.createElement("span");
    dot.className = `queue-dot queue-dot-${statusToneKey(String(props.status_label ?? "OK"))}`;
    dot.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.className = "queue-item-name";
    name.textContent = String(props.name ?? "Unnamed site");

    head.append(dot, name);

    const meta = document.createElement("div");
    meta.className = "queue-item-meta";
    meta.textContent = `${props.status_label ?? "OK"} · ${props.category_label ?? "Site"} · ${props.reported_date ?? "—"}`;

    btn.append(head, meta);
    btn.addEventListener("click", () => {
      exploration.context.flyToFeature(feature, { zoom: 13.5, duration: 450 });
      exploration.context.openDrawer(feature);
    });

    li.append(btn);
    listEl.append(li);
  }

  if (visible.length > 12) {
    const more = document.createElement("li");
    more.className = "queue-more";
    more.textContent = `Showing top 12 of ${visible.length.toLocaleString()} reports. Filter or zoom to narrow.`;
    listEl.append(more);
  }
}

function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  const sync = () => {
    for (const side of ["left", "right"] as const) {
      const btn = document.querySelector<HTMLButtonElement>(`[data-panel-btn="${side}"]`);
      if (btn) btn.setAttribute("aria-expanded", String(!exploration.hasAttribute(`data-collapsed-${side}`)));
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(exploration, { attributes: true, attributeFilter: ["data-collapsed-left", "data-collapsed-right"] });
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const mapEl = document.querySelector("honua-map");
  const moonIcon = btn?.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = btn?.querySelector<SVGElement>('[data-theme-icon="sun"]');
  if (!btn || !exploration) return;

  const applyTheme = (next: "light" | "dark") => {
    exploration.setAttribute("theme", next);
    document.documentElement.setAttribute("data-honua-theme", next);
    const currentBasemap = mapEl?.getAttribute("basemap");
    if (currentBasemap === "paper" || currentBasemap === "daylight" || currentBasemap === "dark") {
      mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
    }
    const isDark = next === "dark";
    btn.setAttribute("aria-pressed", String(isDark));
    btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    if (moonIcon) moonIcon.toggleAttribute("hidden", isDark);
    if (sunIcon) sunIcon.toggleAttribute("hidden", !isDark);
    if (exploration.context.getSnapshot().allFeatures.length > 0) {
      exploration.context.setVisualization({
        kind: "categorical",
        field: "status_label",
        categories: statusColorsFor(next),
      });
    }
  };

  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
}

function renderDataNote(
  urgentCount: number,
  attentionCount: number,
  nullGeomCount: number,
  minTs: number | null,
  maxTs: number | null,
): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (minTs !== null && maxTs !== null) {
    parts.push(`Report window: ${DATE_FMT.format(new Date(minTs))} – ${DATE_FMT.format(new Date(maxTs))}.`);
  }
  parts.push(`${urgentCount} urgent, ${attentionCount} needing attention.`);
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

async function runLiveLoad(exploration: HonuaExplorationElement | null): Promise<void> {
  const runId = ++activeRunId;
  const controller = new AbortController();
  const host = new URL(SERVER).host;

  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");

  document.body.dataset.state = "loading";
  if (loadingOverlay) loadingOverlay.hidden = false;
  if (errorOverlay) errorOverlay.hidden = true;
  if (fallbackToast) fallbackToast.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;

  setLoadingDetail("Loading live inspections…", `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState("pending", "Checking OGC API Features and GeoServices REST…");
  setDoorState("ogc", "Reading", "pending", "Connecting…");
  setDoorState("geoservices", "Reading", "pending", "Connecting…");

  const honua = createHonua({ baseUrl: SERVER });

  try {
    const settled = await Promise.allSettled(
      DOORS.map(async (door) => {
        const source = await honua.open<Record<string, unknown>>(door.url, { signal: controller.signal });
        const result = await readAllPages(source, door, controller.signal, (loaded, page) => {
          if (runId !== activeRunId) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} reports read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              "Loading live inspections…",
              `Read ${loaded.toLocaleString()} reports from OGC API Features (page ${page})`,
            );
          }
        });
        if (runId === activeRunId) {
          const [countPart, timingPart] = formatDoorMetrics(result);
          setDoorState(door.id, "Live", "ok", countPart, timingPart);
        }
        return result;
      }),
    );

    if (runId !== activeRunId) return;

    const [ogcResult, geoResult] = settled;
    const ogcData = ogcResult.status === "fulfilled" ? ogcResult.value : null;
    const geoData = geoResult.status === "fulfilled" ? geoResult.value : null;

    if (!ogcData) {
      setDoorState(
        "ogc",
        "Error",
        "error",
        errorMessage(ogcResult.status === "rejected" ? ogcResult.reason : "Unreachable"),
      );
    }
    if (!geoData) {
      setDoorState(
        "geoservices",
        "Error",
        "error",
        errorMessage(geoResult.status === "rejected" ? geoResult.reason : "Unreachable"),
      );
    }

    const chosen = ogcData ?? geoData;
    if (!chosen) {
      const ogcErr = ogcResult.status === "rejected" ? errorMessage(ogcResult.reason) : "Unknown error";
      const geoErr = geoResult.status === "rejected" ? errorMessage(geoResult.reason) : "Unknown error";
      document.body.dataset.state = "error";
      if (loadingOverlay) loadingOverlay.hidden = true;
      if (errorOverlay) errorOverlay.hidden = false;
      if (errorDetail) {
        errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
      }
      setVerificationState("error", "Both live endpoints failed to respond.");
      return;
    }

    const isFallback = !ogcData && Boolean(geoData);
    if (isFallback) {
      const [countPart, timingPart] = formatDoorMetrics(chosen);
      setDoorState("geoservices", "Fallback", "warn", countPart, timingPart);
      setVerificationState(
        "warn",
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} reports).`,
      );
      if (fallbackToast && fallbackText) {
        fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
        fallbackToast.hidden = false;
      }
    } else if (ogcData && geoData) {
      const matches = ogcData.features.length === geoData.features.length;
      setVerificationState(
        matches ? "ok" : "warn",
        matches
          ? `Verified match: ${ogcData.features.length.toLocaleString()} reports on both protocols.`
          : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} reports). GeoServices REST unreachable.`,
      );
    }

    const enriched = enrichFeatures(chosen.features);
    renderDataNote(
      enriched.urgentCount,
      enriched.attentionCount,
      enriched.nullGeomCount,
      enriched.minTs,
      enriched.maxTs,
    );

    registerHonuaSource("maui-inspections", {
      id: LAYER,
      features: enriched.features,
      colorField: "status_label",
    });

    exploration?.context.setVisualization({
      kind: "categorical",
      field: "status_label",
      categories: statusColorsFor(exploration.getAttribute("theme")),
    });

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
    if (exploration) renderPriorityQueue(exploration);
  } finally {
    if (runId === activeRunId && refreshBtn) refreshBtn.disabled = false;
    void honua.dispose();
  }
}

function init(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => renderPriorityQueue(exploration));
  }

  const retry = () => {
    void runLiveLoad(exploration);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runLiveLoad(exploration);
}

init();
