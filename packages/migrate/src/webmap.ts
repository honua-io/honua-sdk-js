import type { SourceLocator } from "@honua/sdk";

export interface WebMapOperationalLayer {
  readonly id?: string;
  readonly title?: string;
  readonly url?: string;
  readonly opacity?: number;
  readonly visibility?: boolean;
}

export interface WebMapJson {
  readonly version?: string;
  readonly operationalLayers?: readonly WebMapOperationalLayer[];
  readonly baseMap?: { readonly title?: string };
}

export interface ConvertedHonuaMap {
  readonly basemap: "light" | "dark" | "satellite";
  readonly sources: readonly SourceLocator[];
  readonly warnings: readonly string[];
}

/** Quarantined Esri WebMap JSON → Honua v1 converter (never shipped in @honua/sdk core). */
export function convertWebMapToHonua(webmap: WebMapJson): ConvertedHonuaMap {
  const warnings: string[] = [];
  const sources: SourceLocator[] = [];
  const baseTitle = (webmap.baseMap?.title ?? "").toLowerCase();
  const basemap: "light" | "dark" | "satellite" = baseTitle.includes("dark")
    ? "dark"
    : baseTitle.includes("imagery") || baseTitle.includes("satellite")
      ? "satellite"
      : "light";

  for (const layer of webmap.operationalLayers ?? []) {
    if (!layer.url) {
      warnings.push(`Skipped operational layer "${layer.title ?? layer.id ?? "unnamed"}" with no URL`);
      continue;
    }
    sources.push({ id: layer.id ?? layer.title, url: layer.url });
  }

  return { basemap, sources, warnings };
}
