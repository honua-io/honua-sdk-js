import type { Feature, Geometry } from "geojson";

export interface ClassificationResult {
  readonly cls: string;
  readonly label: string;
  readonly height?: number;
}

export type FeatureClassifier = (props: Record<string, unknown>) => ClassificationResult;

function asText(value: unknown, fallback = ""): string {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function asPositiveNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function classifyBuilding(props: Record<string, unknown>): ClassificationResult {
  const height = asPositiveNumber(props.render_height ?? props.height, 4);
  const name = asText(props.name) || `Structure #${asText(props.id, "0")}`;
  if (height >= 30) return { cls: "30 m+", label: name, height };
  if (height >= 15) return { cls: "15–30 m", label: name, height };
  if (height >= 8) return { cls: "8–15 m", label: name, height };
  if (height > 4) return { cls: "4–8 m", label: name, height };
  return { cls: "≤ 4 m", label: name, height };
}

export function classifyPlace(props: Record<string, unknown>): ClassificationResult {
  const fc = asText(props.feature_class, "Civic").toLowerCase();
  const label = asText(props.name, "Unnamed landmark");
  if (/(summit|crater|pillar|ridge|cliff|bench|lava|gap|slope)/.test(fc)) {
    return { cls: "Summits & Craters", label };
  }
  if (/(valley|flat|plain|basin|woods|forest|park|reserve|range|area)/.test(fc)) {
    return { cls: "Valleys & Uplands", label };
  }
  if (/(stream|spring|falls|lake|reservoir|canal|swamp|well|arroyo)/.test(fc)) {
    return { cls: "Waters & Streams", label };
  }
  if (/(bay|beach|cape|harbor|bar|sea|gut|channel|island|arch)/.test(fc)) {
    return { cls: "Coasts & Bays", label };
  }
  return { cls: "Civic & Settlements", label };
}

export function classifyZoning(props: Record<string, unknown>): ClassificationResult {
  const dist = `${asText(props.zone_code)} ${asText(props.zone_dist)}`.toUpperCase();
  const label = asText(props.zone_dist) || asText(props.zone_code, "Zone");
  if (/^(R-|R\d|RES|RU-|RR)/.test(dist) || dist.includes("RESID")) return { cls: "Residential", label };
  if (/^(B-|M-|SBR|CMX|BUS|IND)/.test(dist) || dist.includes("BUSIN") || dist.includes("INDUS")) {
    return { cls: "Business & Industrial", label };
  }
  if (/^(AG|RURAL|CONSERV)/.test(dist) || dist.includes("AGRIC")) return { cls: "Agriculture & Rural", label };
  if (/^(A-|H-|HTL|APT|HOTEL)/.test(dist) || dist.includes("APART") || dist.includes("HOTEL")) {
    return { cls: "Apartment & Hotel", label };
  }
  if (/^(PK|OS|PARK|OPEN)/.test(dist) || dist.includes("PARK")) return { cls: "Park & Open Space", label };
  if (/^(P-|HD|PUB|HIST)/.test(dist) || dist.includes("PUBLIC") || dist.includes("HIST")) {
    return { cls: "Public & Historic", label };
  }
  return { cls: "Interim & Road", label };
}

export function classifyRoad(props: Record<string, unknown>): ClassificationResult {
  const owner = asText(props.ownership).toUpperCase();
  const label = asText(props.fullname) || asText(props.streetname, "Unnamed road");
  if (!owner || owner === "NO DATA" || owner === "." || owner === "UNKNOWN") return { cls: "Unlisted", label };
  if (owner.includes("HAWAIIAN HOME")) return { cls: "Hawaiian Home Lands", label };
  if (owner.includes("COUNTY") || owner === "GOVERNMENT" || owner === "GOVERNMENT ROAD") {
    return { cls: "County", label };
  }
  if (owner === "STATE" || owner.startsWith("STATE ") || owner.includes("STATE OF HAWAII")) {
    return { cls: "State", label };
  }
  return { cls: "Private / HOA", label };
}

export function classifyParcel(props: Record<string, unknown>): ClassificationResult {
  const acres = asPositiveNumber(props.gisacres ?? props.taxacres, 0);
  const rawTmk = asText(props.tmk_txt);
  const label = /^\d{9}$/.test(rawTmk)
    ? `TMK ${rawTmk[0]}-${rawTmk[1]}-${rawTmk[2]}-${rawTmk.slice(3, 6)}:${rawTmk.slice(6)}`
    : rawTmk || `Parcel #${asText(props.id, "0")}`;
  if (acres >= 2) return { cls: "2+ ac", label };
  if (acres >= 0.5) return { cls: "0.5–2 ac", label };
  if (acres >= 0.2) return { cls: "0.2–0.5 ac", label };
  return { cls: "< 0.2 ac", label };
}

export function classifyInspection(props: Record<string, unknown>): ClassificationResult {
  const status = asText(props.status).toLowerCase();
  const label = asText(props.name, "Inspection site");
  if (status.includes("urgent") || status.includes("crit") || status.includes("high")) {
    return { cls: "Urgent", label };
  }
  if (status.includes("attention") || status.includes("warn") || status.includes("open") || status.includes("sched")) {
    return { cls: "Needs attention", label };
  }
  return { cls: "OK", label };
}

export function classifyFlood(props: Record<string, unknown>): ClassificationResult {
  const code = asText(props.fld_zone, "X").toUpperCase();
  const label = `Zone ${code}`;
  if (code.startsWith("V")) return { cls: "Coastal Wave (VE/V)", label };
  if (code.startsWith("A")) return { cls: "1% Floodplain (AE/A)", label };
  if (code.startsWith("X") || code === "B" || code === "C") return { cls: "Minimal (X)", label };
  return { cls: "Undetermined (D)", label };
}

export function normalizePreviewFeatures(
  classify: FeatureClassifier,
  rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[],
): Feature<Geometry, Record<string, unknown>>[] {
  const out: Feature<Geometry, Record<string, unknown>>[] = [];
  for (const feature of rawFeatures) {
    if (!feature.geometry) continue;
    const props = feature.properties ?? {};
    const classified = classify(props);
    out.push({
      type: "Feature",
      id: feature.id ?? (props.id as string | number | undefined),
      geometry: feature.geometry,
      properties: {
        ...props,
        preview_class: classified.cls,
        preview_label: classified.label,
        render_height: classified.height ?? asPositiveNumber(props.render_height ?? props.height, 4),
      },
    });
  }
  return out;
}
