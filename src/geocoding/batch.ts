export interface BatchGeocodeRecord {
  readonly objectId?: number;
  readonly singleLine?: string;
  readonly address?: string;
  readonly city?: string;
  readonly region?: string;
  readonly postal?: string;
  readonly countryCode?: string;
}

export type BatchGeocodeInput = string | BatchGeocodeRecord;

export interface BatchGeocodeOptions {
  readonly spatialReferenceWkid?: number;
  readonly countryCodes?: string;
  readonly outFields?: readonly string[] | string;
  readonly provider?: string;
  readonly signal?: AbortSignal;
}

export interface BatchGeocodeLocation {
  readonly resultId: number;
  readonly address: string;
  readonly matched: boolean;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly score: number;
  readonly attributes: Record<string, string | null>;
}

export interface BatchGeocodeServerLocation {
  readonly resultId: number;
  readonly address: string;
  readonly location: { readonly x: number; readonly y: number } | null;
  readonly score: number;
  readonly attributes?: Record<string, unknown>;
}

export interface BatchGeocodeServerResponse {
  readonly spatialReference?: Record<string, unknown>;
  readonly locations?: readonly BatchGeocodeServerLocation[];
  readonly error?: { readonly code: number; readonly message: string; readonly details?: string[] };
}

export function buildBatchGeocodeBody(inputs: readonly BatchGeocodeInput[], options?: BatchGeocodeOptions): string {
  const records = inputs.map((entry, index) => ({
    attributes: toBatchAttributes(entry, index + 1),
  }));
  const params = new URLSearchParams();
  params.set("f", "json");
  params.set("addresses", JSON.stringify({ records }));
  if (options?.spatialReferenceWkid !== undefined) params.set("outSR", String(options.spatialReferenceWkid));
  if (options?.countryCodes !== undefined) params.set("countryCode", options.countryCodes);
  if (options?.outFields !== undefined) {
    params.set("outFields", typeof options.outFields === "string" ? options.outFields : options.outFields.join(","));
  }
  if (options?.provider !== undefined) params.set("provider", options.provider);
  return params.toString();
}

export function normalizeBatchLocations(
  locations: readonly BatchGeocodeServerLocation[] | undefined,
  stringify: (attrs: Record<string, unknown>) => Record<string, string | null>,
): BatchGeocodeLocation[] {
  return (locations ?? []).map((entry) => {
    const matched = entry.location !== null && Number.isFinite(entry.location.x) && Number.isFinite(entry.location.y);
    return {
      resultId: entry.resultId,
      address: entry.address,
      matched,
      longitude: matched ? entry.location!.x : null,
      latitude: matched ? entry.location!.y : null,
      score: entry.score,
      attributes: stringify(entry.attributes ?? {}),
    };
  });
}

function toBatchAttributes(entry: BatchGeocodeInput, fallbackId: number): Record<string, string | number> {
  if (typeof entry === "string") {
    return { OBJECTID: fallbackId, SingleLine: entry };
  }
  const attrs: Record<string, string | number> = { OBJECTID: entry.objectId ?? fallbackId };
  if (entry.singleLine !== undefined) attrs.SingleLine = entry.singleLine;
  if (entry.address !== undefined) attrs.Address = entry.address;
  if (entry.city !== undefined) attrs.City = entry.city;
  if (entry.region !== undefined) attrs.Region = entry.region;
  if (entry.postal !== undefined) attrs.Postal = entry.postal;
  if (entry.countryCode !== undefined) attrs.CountryCode = entry.countryCode;
  return attrs;
}
