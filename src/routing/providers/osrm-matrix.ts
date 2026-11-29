import { HonuaHttpError } from "../../core/errors.js";
import { type ProviderTransportOptions, providerGetJson } from "../../geocoding/provider-http.js";
import {
  type ProviderTravelMatrixResult,
  type TravelMatrixRequest,
  assertTravelMatrixRequest,
  travelCostOf,
} from "../matrix.js";
import type { RoutingProvenance } from "../provider.js";

interface OsrmMatrixContext {
  readonly baseUrl: string;
  readonly profile: string;
  readonly provenance: RoutingProvenance;
  readonly transport: ProviderTransportOptions;
}

interface OsrmTableResponse {
  code?: string;
  message?: string;
  durations?: (number | null)[][];
  distances?: (number | null)[][];
}

/** @internal One `/table` request from the origin (source 0) to every destination. */
export async function osrmTravelMatrix(
  context: OsrmMatrixContext,
  request: TravelMatrixRequest,
): Promise<ProviderTravelMatrixResult> {
  assertTravelMatrixRequest(request);
  const coordinates = [request.origin, ...request.destinations]
    .map((position) => `${position.longitude},${position.latitude}`)
    .join(";");
  const params = new URLSearchParams({
    sources: "0",
    destinations: request.destinations.map((_, index) => String(index + 1)).join(";"),
    annotations: "duration,distance",
  });
  const data = await providerGetJson<OsrmTableResponse>(
    `${context.baseUrl}/table/v1/${encodeURIComponent(context.profile)}/${coordinates}?${params.toString()}`,
    { ...context.transport, signal: request.signal, label: "osrm table" },
  );
  const durations = data.durations?.[0];
  if (data.code !== "Ok" || durations?.length !== request.destinations.length) {
    throw new HonuaHttpError(200, `OSRM table error: ${data.code ?? "no durations"}`, data);
  }
  const distances = data.distances?.[0];
  return {
    costs: durations.map((duration, index) => travelCostOf(duration, distances?.[index])),
    provenance: context.provenance,
  };
}
