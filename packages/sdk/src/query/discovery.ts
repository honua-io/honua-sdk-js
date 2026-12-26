import { HonuaValidationError } from "../errors.js";
import { clientTransport, trimTrailingSlashes } from "../http.js";
import type { HonuaClient } from "../types.js";

export interface DiscoveredService {
  readonly name: string;
  readonly type: string;
  readonly url: string;
}

export interface DiscoveredLayer {
  readonly id: number;
  readonly name: string;
  readonly kind: "layer" | "table";
  readonly geometryType?: string;
  readonly url: string;
}

export interface DiscoverServicesOptions {
  readonly restBasePath?: string;
  readonly includeFolders?: boolean;
  readonly signal?: AbortSignal;
}

export interface DiscoverLayersOptions {
  readonly restBasePath?: string;
  readonly serviceType?: string;
  readonly signal?: AbortSignal;
}

interface RawCatalogReply {
  readonly services?: readonly { readonly name?: unknown; readonly type?: unknown }[];
  readonly folders?: readonly unknown[];
}

interface RawServiceReply {
  readonly layers?: readonly Record<string, unknown>[];
  readonly tables?: readonly Record<string, unknown>[];
}

function encodePath(value: string): string {
  return value.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

function toServiceList(
  restBase: string,
  entries: readonly { readonly name?: unknown; readonly type?: unknown }[],
): DiscoveredService[] {
  return entries.flatMap((entry) => {
    if (typeof entry.name !== "string" || typeof entry.type !== "string") return [];
    const encoded = encodePath(entry.name);
    return [
      { name: entry.name, type: entry.type, url: `${restBase}/services/${encoded}/${encodeURIComponent(entry.type)}` },
    ];
  });
}

function toLayerEntries(
  serviceUrl: string,
  items: readonly Record<string, unknown>[] | undefined,
  kind: "layer" | "table",
): DiscoveredLayer[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id < 0) return [];
    const name = typeof item.name === "string" ? item.name : String(id);
    const geometryType = typeof item.geometryType === "string" ? item.geometryType : undefined;
    return [{ id, name, kind, ...(geometryType ? { geometryType } : {}), url: `${serviceUrl}/${id}` }];
  });
}

/**
 * List published services from the public GeoServices REST catalog without requiring admin access.
 */
export async function discoverServices(
  client: HonuaClient,
  options: DiscoverServicesOptions = {},
): Promise<readonly DiscoveredService[]> {
  const transport = clientTransport(client);
  const restBase = trimTrailingSlashes(options.restBasePath ?? "/rest");
  const seenFolders = new Set<string>([""]);
  const pending: string[] = [""];
  const discovered: DiscoveredService[] = [];
  while (pending.length) {
    const folder = pending.shift()!;
    const path = folder ? `${restBase}/services/${encodePath(folder)}?f=json` : `${restBase}/services?f=json`;
    const reply = await transport.json<RawCatalogReply>(path, { signal: options.signal });
    if (Array.isArray(reply.services)) discovered.push(...toServiceList(restBase, reply.services));
    if (options.includeFolders === false || !Array.isArray(reply.folders)) continue;
    for (const raw of reply.folders) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      const next = folder ? `${folder}/${raw.trim()}` : raw.trim();
      if (!seenFolders.has(next)) {
        seenFolders.add(next);
        pending.push(next);
      }
    }
  }
  return discovered;
}

/**
 * List layers and tables exposed by one published service without requiring admin access.
 */
export async function discoverLayers(
  client: HonuaClient,
  service: string,
  options: DiscoverLayersOptions = {},
): Promise<readonly DiscoveredLayer[]> {
  const clean = service.trim();
  if (!clean) throw new HonuaValidationError("service must be a non-empty string");
  const transport = clientTransport(client);
  const restBase = trimTrailingSlashes(options.restBasePath ?? "/rest");
  const serviceType = encodeURIComponent(options.serviceType?.trim() || "FeatureServer");
  const serviceUrl = `${restBase}/services/${encodePath(clean)}/${serviceType}`;
  const reply = await transport.json<RawServiceReply>(`${serviceUrl}?f=json`, { signal: options.signal });
  return [...toLayerEntries(serviceUrl, reply.layers, "layer"), ...toLayerEntries(serviceUrl, reply.tables, "table")];
}
