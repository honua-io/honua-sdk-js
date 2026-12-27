import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface LiveEnvironment {
  readonly tier: string;
  readonly serverUrl: string;
  readonly proxyUrl: string;
  readonly prefixedUrl: string;
  readonly proxyControlUrl: string;
  readonly secondOriginUrl: string;
  readonly secondOriginControlUrl: string;
  readonly apiKey: string;
  readonly expectedPath: string;
  readonly scenariosPath: string;
  readonly dataCommand: string;
}

export const LAYERS = {
  points_50k: 72001,
  points_100k: 72002,
  edge: 72003,
  zones_utm: 72004,
  points_filtered: 72005,
  editable: 72006,
  replica: 72007,
  points_900: 72008,
  zones_north_first: 72009,
} as const;
export type LayerName = keyof typeof LAYERS;
export const SERVICE = "sdk_conformance";
export const SERVICE_PATH = `rest/services/${SERVICE}/FeatureServer`;

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

function environmentPath(): string {
  const path = process.env.SDK_CONFORMANCE_ENVIRONMENT;
  if (path) return path;
  throw new Error("Set SDK_CONFORMANCE_ENVIRONMENT to the environment.json of a running conformance server");
}

export const environment: LiveEnvironment = readJson(environmentPath());
/** The answer key, computed in the database and never through the API. */
export const expected = readJson(environment.expectedPath);
export const readSuiteFile = (name: string) => readJson(join(dirname(environment.scenariosPath), name));

export function resetData(): void {
  execFileSync(environment.dataCommand, ["reset"], { stdio: "pipe" });
}

export function editOnServer(): void {
  execFileSync(environment.dataCommand, ["server-edit"], { stdio: "pipe" });
}

/** Make the server forget every upload that it could recognise by its key, as it does after 24 hours. */
export function forgetUploads(): void {
  const { containers } = readJson(join(dirname(environmentPath()), "resources.json")) as { containers: string[] };
  const database = containers.find((name) => name.endsWith("-database"));
  if (!database) throw new Error("The conformance server has no database container");
  const expire = "UPDATE honua.idempotency_reservations SET expires_at = now() - interval '1 second'";
  const connect = ["psql", "-U", "honua", "-d", "honua_test", "-v", "ON_ERROR_STOP=1"];
  execFileSync("docker", ["exec", database, ...connect, "-c", expire], { stdio: "pipe" });
}

export const layerUrl = (layer: LayerName, base = environment.proxyUrl) => `${base}/${SERVICE_PATH}/${LAYERS[layer]}`;

/** Whole numbers that a JavaScript number cannot hold stay text. */
const keepWholeNumbers = (_key: string, value: unknown, { source = "" }: { source?: string } = {}) =>
  typeof value === "number" && !Number.isSafeInteger(value) && /^-?\d+$/.test(source) ? source : value;

/** Read stored rows with plain HTTP, past the SDK and the proxy, to judge what an edit really did. */
async function queryServer(layer: LayerName, parameters: Record<string, string>) {
  const query = new URLSearchParams({
    f: "json",
    where: "1=1",
    outFields: "*",
    orderByFields: "objectid",
    ...parameters,
  });
  const response = await fetch(`${layerUrl(layer, environment.serverUrl)}/query?${query}`, {
    headers: { "X-API-Key": environment.apiKey },
  });
  const body = JSON.parse(await response.text(), keepWholeNumbers);
  if (!response.ok || body.error)
    throw new Error(`The server could not be read: ${JSON.stringify(body.error ?? body)}`);
  return body;
}

export interface StoredRow {
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly geometry?: { readonly x: number; readonly y: number };
}

export async function storedRows(layer: LayerName, where = "1=1"): Promise<readonly StoredRow[]> {
  const { features, exceededTransferLimit } = await queryServer(layer, { where });
  if (exceededTransferLimit) throw new Error("The check needs every row and received one page");
  return features;
}

export async function storedExtent(layer: LayerName): Promise<readonly [number, number, number, number]> {
  const { extent } = await queryServer(layer, { returnExtentOnly: "true", outSR: "4326" });
  return [extent.xmin, extent.ymin, extent.xmax, extent.ymax];
}

export async function storedIds(layer: LayerName, where = "1=1"): Promise<readonly number[]> {
  return (await queryServer(layer, { where, returnIdsOnly: "true" })).objectIds;
}

export async function storedSum(layer: LayerName, field: string, where = "1=1"): Promise<number> {
  const total = { statisticType: "sum", onStatisticField: field, outStatisticFieldName: "total" };
  const { features } = await queryServer(layer, { where, outStatistics: JSON.stringify([total]), orderByFields: "" });
  return Number(features[0].attributes.total);
}

export async function storedCount(layer: LayerName, where = "1=1"): Promise<number> {
  return (await queryServer(layer, { where, returnCountOnly: "true" })).count;
}

export interface StoredAttachment {
  readonly id: number;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

/** Read stored attachment metadata with plain HTTP, past the SDK and the proxy. */
export async function storedAttachments(layer: LayerName, objectId: number): Promise<readonly StoredAttachment[]> {
  const response = await fetch(`${layerUrl(layer, environment.serverUrl)}/${objectId}/attachments?f=json`, {
    headers: { "X-API-Key": environment.apiKey },
  });
  const body = (await response.json()) as {
    readonly attachmentInfos?: readonly StoredAttachment[];
    readonly error?: unknown;
  };
  if (!response.ok || body.error)
    throw new Error(`The server attachments could not be read: ${JSON.stringify(body.error ?? body)}`);
  return Array.isArray(body.attachmentInfos) ? body.attachmentInfos : [];
}
