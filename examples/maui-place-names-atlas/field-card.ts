import { haversineDistanceMeters } from "@honua/sdk/geometry";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature, Geometry } from "geojson";
import {
  FEET_PER_METER,
  type LandformFamily,
  METERS_PER_MILE,
  type PlaceProperties,
  SERVER,
  familyColorsFor,
} from "./config.js";
import { extractPointCoords, isAbortError } from "./data.js";

type ElevationResult = { readonly status: "ok"; readonly text: string } | { readonly status: "aborted" };

interface NeighborEntry {
  readonly feature: Feature<Geometry | null>;
  readonly distM: number;
}

let elevationController: AbortController | null = null;
let selectedCardId: string | number | null = null;

export function hasSelectedCard(): boolean {
  return selectedCardId !== null;
}

export async function queryTerrainElevation(lng: number, lat: number): Promise<ElevationResult> {
  elevationController?.abort();
  const controller = new AbortController();
  elevationController = controller;
  try {
    const params = new URLSearchParams({
      geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }),
      returnGeometry: "false",
      returnCatalogItems: "false",
      f: "json",
    });
    const res = await fetch(`${SERVER}/rest/services/maui-terrain/ImageServer/identify?${params}`, {
      signal: controller.signal,
    });
    if (!res.ok) return controller.signal.aborted ? { status: "aborted" } : { status: "ok", text: "Unavailable" };
    const data = (await res.json()) as { value?: string | number; properties?: { HasData?: boolean; Band_1?: number } };
    if (controller.signal.aborted) return { status: "aborted" };
    const rawVal = data.properties?.Band_1 ?? (data.value !== undefined ? Number(data.value) : Number.NaN);
    if (!Number.isFinite(rawVal) || data.properties?.HasData === false) {
      return { status: "ok", text: "Offshore / sea level" };
    }
    const meters = Math.max(0, Math.round(rawVal));
    return {
      status: "ok",
      text: `${Math.round(meters * FEET_PER_METER).toLocaleString()} ft (${meters.toLocaleString()} m)`,
    };
  } catch (err) {
    return isAbortError(err) ? { status: "aborted" } : { status: "ok", text: "Unavailable" };
  }
}

function populateCardMetadata(
  feature: Feature<Geometry | null>,
  coords: [number, number] | null,
  theme: string | null,
): void {
  const p = (feature.properties ?? {}) as Partial<PlaceProperties>;
  const family = (p.landform_family ?? "Civic & Settlements") as LandformFamily;
  const dotEl = document.querySelector<HTMLElement>("[data-card-dot]");
  const familyLabelEl = document.querySelector<HTMLElement>("[data-card-family-label]");
  const nameEl = document.querySelector<HTMLElement>("[data-card-name]");
  const classEl = document.querySelector<HTMLElement>("[data-card-class]");
  const countyEl = document.querySelector<HTMLElement>("[data-card-county]");
  const coordsEl = document.querySelector<HTMLElement>("[data-card-coords]");
  if (dotEl) dotEl.style.background = familyColorsFor(theme)[family];
  if (familyLabelEl) familyLabelEl.textContent = family;
  if (nameEl) nameEl.textContent = String(p.name ?? "Unnamed landmark");
  if (classEl) classEl.textContent = String(p.feature_class ?? "—");
  if (countyEl) countyEl.textContent = `${String(p.county_name ?? "Maui")} County`;
  if (coordsEl) {
    coordsEl.textContent = coords ? `${coords[1].toFixed(4)}°N, ${Math.abs(coords[0]).toFixed(4)}°W` : "—";
  }
}

function updateCardElevation(id: string | number | null, coords: [number, number] | null): void {
  const elevEl = document.querySelector<HTMLElement>("[data-card-elevation]");
  if (!elevEl) return;
  if (!coords) {
    elevEl.textContent = "—";
    return;
  }
  if (selectedCardId === id) return;
  selectedCardId = id;
  elevEl.textContent = "Querying DEM…";
  void queryTerrainElevation(coords[0], coords[1]).then((result) => {
    if (result.status === "ok" && selectedCardId === id) {
      elevEl.textContent = result.text;
    }
  });
}

function findNearestLandmarks(
  all: readonly Feature<Geometry | null>[],
  targetId: string | number | null,
  coords: [number, number],
): NeighborEntry[] {
  const neighbors: NeighborEntry[] = [];
  for (const candidate of all) {
    const cp = (candidate.properties ?? {}) as Partial<PlaceProperties>;
    if ((cp.id ?? candidate.id) === targetId) continue;
    const cc = extractPointCoords(candidate.geometry);
    if (!cc) continue;
    const distM = haversineDistanceMeters(coords, cc);
    if (Number.isFinite(distM)) neighbors.push({ feature: candidate, distM });
  }
  return neighbors.sort((a, b) => a.distM - b.distM).slice(0, 3);
}

function createNearbyItem(exploration: HonuaExplorationElement, item: NeighborEntry): HTMLLIElement {
  const np = (item.feature.properties ?? {}) as Partial<PlaceProperties>;
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "nearby-btn";
  const nSpan = document.createElement("span");
  nSpan.className = "nearby-name";
  nSpan.textContent = `${String(np.name ?? "Landmark")} · ${String(np.feature_class ?? "")}`;
  const dSpan = document.createElement("span");
  dSpan.className = "nearby-dist";
  const miles = item.distM / METERS_PER_MILE;
  dSpan.textContent = miles < 0.1 ? `${Math.round(item.distM)} m` : `${miles.toFixed(2)} mi`;
  btn.append(nSpan, dSpan);
  btn.addEventListener("click", () => {
    exploration.context.flyToFeature(item.feature, { zoom: 13.4, duration: 480 });
    exploration.context.selectFeature(item.feature, { openDrawer: false });
  });
  li.append(btn);
  return li;
}

export function renderFieldCard(exploration: HonuaExplorationElement, feature: Feature<Geometry | null> | null): void {
  const card = document.querySelector<HTMLElement>("[data-field-card]");
  if (!card) return;
  if (!feature) {
    selectedCardId = null;
    elevationController?.abort();
    card.hidden = true;
    return;
  }
  const p = (feature.properties ?? {}) as Partial<PlaceProperties>;
  const id = p.id ?? feature.id ?? null;
  const coords = extractPointCoords(feature.geometry);
  populateCardMetadata(feature, coords, exploration.getAttribute("theme"));
  card.hidden = false;
  updateCardElevation(id, coords);
  const nearbyList = document.querySelector<HTMLUListElement>("[data-card-nearby]");
  if (nearbyList && coords) {
    const nearest = findNearestLandmarks(exploration.context.getSnapshot().allFeatures, id, coords);
    nearbyList.replaceChildren(...nearest.map((item) => createNearbyItem(exploration, item)));
  }
}
