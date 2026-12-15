import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { Feature } from "geojson";

const SERVER = new URLSearchParams(location.search).get("server") ?? "https://demo.honua.io";
const LAYER = "maui-flood-hazard";
const DOORS = [
  { id: "ogc", label: "OGC API Features", url: `${SERVER}/ogc/features/collections/${LAYER}` },
  { id: "geoservices", label: "GeoServices REST", url: `${SERVER}/rest/services/${LAYER}/FeatureServer/4` },
] as const;
const PAGE_SIZE = 1000;
const SQ_M_PER_ACRE = 4046.8564224;
const RISK_COLORS = { "High risk": "#c2410c", "Moderate or low": "#0e7490", "Other or undetermined": "#a8a29e" };

function riskOf(zone: unknown): keyof typeof RISK_COLORS {
  const z = String(zone ?? "").toUpperCase();
  if (/^(A|V)/.test(z)) return "High risk";
  if (z.startsWith("X") || z === "B" || z === "C") return "Moderate or low";
  return "Other or undetermined";
}

function withExposure(feature: Feature): Feature {
  const acres = geodesicAreaSqMeters(feature.geometry) / SQ_M_PER_ACRE;
  const risk = riskOf(feature.properties?.fld_zone);
  const high_risk_acres = risk === "High risk" ? acres : 0;
  return { ...feature, properties: { ...feature.properties, risk, acres, high_risk_acres } };
}

async function loadAll(source: HonuaSource): Promise<{ features: Feature[]; ms: number; requests: number }> {
  const features: Feature[] = [];
  let ms = 0;
  let requests = 0;
  for (let offset: number | undefined = 0; offset !== undefined; requests++) {
    const page = await source.query({ limit: PAGE_SIZE, offset });
    features.push(...page.features);
    ms += page.receipt.durationMs;
    offset = page.features.length ? page.nextOffset : undefined;
  }
  return { features, ms, requests };
}

function report(id: string, text: string): void {
  const cell = document.querySelector(`[data-door="${id}"]`);
  if (cell) cell.textContent = text;
}

async function main(): Promise<void> {
  const honua = createHonua({ baseUrl: SERVER });
  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  const loads = DOORS.map(async (door) => {
    const result = await loadAll(await honua.open(door.url));
    report(
      door.id,
      `${result.features.length.toLocaleString()} zones · ${Math.round(result.ms)} ms · ${result.requests} requests`,
    );
    return result;
  });
  const [ogc] = await Promise.allSettled(loads);
  if (ogc.status === "rejected") throw ogc.reason;
  ensureHonuaTheme();
  registerHonuaSource("maui-flood", { id: LAYER, features: ogc.value.features.map(withExposure), colorField: "risk" });
  defineHonuaElements();
  exploration?.context.setVisualization({ kind: "categorical", field: "risk", categories: RISK_COLORS });
  await Promise.allSettled(loads).then((settled) =>
    settled.forEach((s, i) => s.status === "rejected" && report(DOORS[i].id, "Not reachable from this page")),
  );
}

main().catch((err: unknown) => {
  document.body.dataset.state = "error";
  report("ogc", err instanceof Error ? err.message : String(err));
});
