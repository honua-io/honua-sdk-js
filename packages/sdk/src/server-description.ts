import { HonuaAbortError, HonuaError } from "./errors.js";
import type { HttpTransport } from "./http.js";
import type { InspectOptions, SourceField, SourceProtocol } from "./types.js";

const STREAMS = "realtime.feature-streams";

interface Manifest {
  readonly capabilities?: unknown;
}

interface ServerAccess {
  readonly transport: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
}

const KNOWN_STREAMS = new WeakMap<HttpTransport, Map<string, Promise<boolean>>>();

/** Another request would get the same answer, so the server does not have what was asked for. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof HonuaError && Boolean(error.status) && !error.retryable;

/** Wait for work that others wait for too, until this caller cancels. */
export function untilCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new HonuaAbortError(undefined, { cause: signal.reason }));
    if (signal.aborted) cancel();
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

async function readStreams(url: string, { transport, headers }: ServerAccess): Promise<boolean> {
  const { capabilities } = await transport.json<Manifest>(url, { headers, headersFor: url, retries: 0 });
  return Array.isArray(capabilities) && capabilities.some(({ id, available }) => id === STREAMS && available === true);
}

/** Whether a server says that it sends the changes of its layers. A client asks each server once. */
export function sendsChanges(
  root: string,
  access: ServerAccess,
  { refresh, signal }: InspectOptions = {},
): Promise<boolean> {
  const { transport, headers } = access;
  const url = transport.resolveUrl(`${root}/api/v1/capabilities/manifest`);
  const known = KNOWN_STREAMS.get(transport) ?? new Map<string, Promise<boolean>>();
  KNOWN_STREAMS.set(transport, known);
  const key = JSON.stringify([url, headers]);
  const earlier = refresh ? undefined : known.get(key);
  const answer =
    earlier ??
    readStreams(url, access).catch((error) => {
      if (!isRefusal(error)) known.delete(key);
      return false;
    });
  known.set(key, answer);
  return untilCancelled(answer, signal);
}

/** Where a collection is described. A source can also be opened by the address of the rows in it. */
export const collectionAddress = (url: string, protocol: SourceProtocol): string =>
  protocol === "ogc" ? url.replace(/\/items\/?(?=[?#]|$)/, "") : url;

interface LinkReader {
  readonly getJson: (url: string, signal?: AbortSignal) => Promise<{ readonly payload: Record<string, unknown> }>;
  readonly signal?: AbortSignal;
}

interface PropertySchema {
  readonly type?: string | readonly string[];
  readonly format?: string;
  readonly title?: string;
  readonly $ref?: string;
}

const isShape = ({ format = "", $ref = "" }: PropertySchema): boolean =>
  format.startsWith("geometry") || /geojson/i.test($ref);

const TEXT_FORMATS: Readonly<Record<string, SourceField["type"]>> = { date: "date", "date-time": "date", uuid: "guid" };

function fieldType({ type, format }: PropertySchema): SourceField["type"] {
  const [stored] = [type ?? []].flat().filter((name) => name !== "null");
  if (stored === "string") return TEXT_FORMATS[format ?? ""] ?? "string";
  if (stored === "integer" || stored === "number") return "number";
  if (stored === "boolean") return "boolean";
  return stored === "object" || stored === "array" ? "json" : "unknown";
}

/** The kinds of link to a list of fields. A schema has every field, and queryables only those for a filter. */
const FIELD_LISTS = ["schema", "queryables"].flatMap((name) => [
  `http://www.opengis.net/def/rel/ogc/1.0/${name}`,
  `[ogc-rel:${name}]`,
  name,
]);

/** The fields that a collection of OGC API Features links to, or `undefined` when they cannot be read now. */
export async function collectionFields(
  { links }: { readonly links?: unknown },
  base: string,
  { getJson, signal }: LinkReader,
): Promise<SourceField[] | undefined> {
  const listed = (Array.isArray(links) ? links : []) as { readonly rel?: string; readonly href?: string }[];
  const [link] = FIELD_LISTS.flatMap((kind) => listed.filter(({ rel, href }) => rel === kind && href));
  if (!link) return [];
  try {
    const { payload } = await getJson(new URL(link.href!, base).href, signal);
    return Object.entries((payload.properties ?? {}) as Record<string, PropertySchema>)
      .filter(([, schema]) => !isShape(schema))
      .map(([name, schema]) => ({ name, type: fieldType(schema), alias: schema.title }));
  } catch (error) {
    if (signal?.aborted) throw error;
    return isRefusal(error) ? [] : undefined;
  }
}
