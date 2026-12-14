export interface HonuaGeocodeResult {
  readonly label: string;
  readonly lng: number;
  readonly lat: number;
  readonly bbox?: readonly [number, number, number, number];
}

export interface HonuaGeocoder {
  geocode(query: string): Promise<readonly HonuaGeocodeResult[]>;
}

export async function runGeocode(
  geo: HonuaGeocoder | null,
  tpl: string | undefined,
  q: string,
): Promise<readonly HonuaGeocodeResult[]> {
  if (geo) return (await geo.geocode(q)).slice(0, 6);
  if (!tpl || typeof fetch !== "function") return [];
  const enc = encodeURIComponent(q);
  const res = await fetch(
    tpl.includes("{query}") ? tpl.replace("{query}", enc) : `${tpl}${tpl.includes("?") ? "&" : "?"}q=${enc}`,
  );
  if (!res.ok) return [];
  const raw = (await res.json()) as Record<string, unknown> | unknown[];
  const list = Array.isArray(raw) ? raw : (raw?.results ?? raw?.features ?? raw?.items);
  if (!Array.isArray(list)) return [];
  const out: HonuaGeocodeResult[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const p = (r.properties as Record<string, unknown>) ?? r;
    const c = (r.geometry as { coordinates?: unknown[] } | undefined)?.coordinates;
    const [lng, lat] = [Number(r.lng ?? r.lon ?? p.lng ?? p.lon ?? c?.[0]), Number(r.lat ?? p.lat ?? c?.[1])];
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const isN = Array.isArray(r.boundingbox);
    const rb = isN ? (r.boundingbox as unknown[]) : Array.isArray(r.bbox) ? r.bbox : null;
    const bb = rb && rb.length >= 4 ? rb.slice(0, 4).map(Number) : null;
    const bbox = bb?.every(Number.isFinite)
      ? ((isN ? [bb[2], bb[0], bb[3], bb[1]] : bb) as [number, number, number, number])
      : undefined;
    out.push({
      label: String(p.label ?? p.display_name ?? p.name ?? r.label ?? `${lat},${lng}`),
      lng,
      lat,
      ...(bbox ? { bbox } : {}),
    });
    if (out.length === 6) break;
  }
  return out;
}
