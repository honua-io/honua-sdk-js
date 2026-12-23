import { createHash } from "node:crypto";
import { type HonuaClient, type HonuaOptions, type HonuaSource, createHonua } from "@honua/sdk";
import { LAYERS, type LayerName, SERVICE, environment, layerUrl } from "./environment.js";

export type Transport = "geoservices-rest" | "ogc-features" | "odata" | "grpc" | "wfs" | "stac";

export const connect = (options: HonuaOptions = {}): HonuaClient =>
  createHonua({ baseUrl: environment.proxyUrl, apiKey: environment.apiKey, ...options });

export function sourceAddress(transport: Transport, layer: LayerName, base: string) {
  const id = LAYERS[layer];
  switch (transport) {
    case "geoservices-rest":
      return { url: layerUrl(layer, base), protocol: "geoservices" } as const;
    case "ogc-features":
      return { url: `${base}/ogc/features/collections/${id}`, protocol: "ogc" } as const;
    case "odata":
      return { url: `${base}/odata/Layers(${id})/Features`, protocol: "odata" } as const;
    case "grpc":
      return { url: layerUrl(layer, base), protocol: "grpc" } as const;
    case "wfs":
      return { url: `${base}/wfs`, protocol: "wfs", typeName: `${SERVICE}:${layer}` } as const;
    case "stac":
      return { url: `${base}/stac/collections/${id}`, protocol: "stac" } as const;
  }
}

export interface OpenLayer {
  readonly transport: Transport;
  readonly layer: LayerName;
  readonly client: HonuaClient;
  readonly base?: string;
}

export const openLayer = ({ transport, layer, client, base = environment.proxyUrl }: OpenLayer): Promise<HonuaSource> =>
  client.open(sourceAddress(transport, layer, base));

/** Attributes carry the names of the protocol, and OData spells the object id its own way. */
export const objectIdField = (transport: Transport): string => (transport === "odata" ? "ObjectId" : "objectid");

type Identified = { readonly id?: string | number; readonly properties?: Readonly<Record<string, unknown>> | null };

/** The object id as decimal text. OData and WFS put the layer in front of it. */
export function objectIdOf({ id, properties }: Identified): string {
  const text = String(id ?? properties?.objectid ?? properties?.ObjectId ?? "").match(/\d+$/)?.[0];
  if (!text) throw new Error(`A row has no object id: ${JSON.stringify({ id, properties })}`);
  return text;
}

export const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const ascending = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

export const numbersHash = (values: readonly string[]): string => sha256(values.map(BigInt).sort(ascending).join(","));

export const idsHash = (rows: readonly Identified[]): string => numbersHash(rows.map(objectIdOf));

export const sortedIds = (rows: readonly Identified[]): number[] =>
  rows.map((row) => Number(objectIdOf(row))).sort((a, b) => a - b);
