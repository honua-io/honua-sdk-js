import type { ReadRequest } from "./read-request.js";
import { escapeHtml } from "./redaction.js";
import { type RequestContext, explainReply, rejectFailure } from "./server-reply.js";
import type { SourceProtocol } from "./types.js";

type Payload = Record<string, unknown>;

async function unwrapBatch(payload: Payload, request: RequestContext): Promise<Payload> {
  const [reply] = (payload.responses ?? []) as { readonly status?: number; readonly body?: Payload }[];
  if (!reply?.body || !reply.status || reply.status >= 400)
    throw await explainReply({ status: reply?.status ?? 500, body: reply?.body }, request);
  await rejectFailure(reply.body, request);
  return reply.body;
}

/** An OData service takes a long query as one entry of a batch. */
function batchRead(address: URL): ReadRequest | undefined {
  const [root] = /^.*?\/odata(?=\/)/i.exec(address.pathname) ?? [];
  if (root === undefined) return undefined;
  const url = address.pathname.slice(root.length + 1) + address.search.replaceAll("+", "%20");
  const body = JSON.stringify({ requests: [{ id: "1", method: "GET", url }] });
  return {
    url: `${address.origin}${root}/$batch`,
    options: { method: "POST", headers: { "Content-Type": "application/json" }, body },
    unwrap: unwrapBatch,
  };
}

const REQUEST_ATTRIBUTES = ["service", "version", "outputFormat", "count", "startIndex", "resultType"];
const QUERY_ATTRIBUTES = ["typeNames", "srsName"];
const REQUEST_NAMESPACES = 'xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:fes="http://www.opengis.net/fes/2.0"';

function sortElement(order: string): string {
  const properties = order.split(",").map((term) => {
    const [field, direction = "A"] = term.trim().split(/\s+/);
    const isDescending = /^d/i.test(direction);
    return `<fes:SortProperty><fes:ValueReference>${escapeHtml(field)}</fes:ValueReference><fes:SortOrder>${isDescending ? "DESC" : "ASC"}</fes:SortOrder></fes:SortProperty>`;
  });
  return `<fes:SortBy>${properties.join("")}</fes:SortBy>`;
}

/**
 * A WFS takes a long filter as a document. Servers limit the length of each parameter, also in a form. Parameters that
 * the standard does not know stay in the address.
 */
function documentRead(address: URL): ReadRequest | undefined {
  /** Take a parameter out of the address. The case of its name does not matter to a WFS. */
  const take = (wanted: string): string | undefined => {
    const name = [...address.searchParams.keys()].find((key) => key.toLowerCase() === wanted.toLowerCase());
    const value = name === undefined ? undefined : address.searchParams.get(name);
    if (name !== undefined) address.searchParams.delete(name);
    return value || undefined;
  };
  const filter = take("filter");
  if (!filter) return undefined;
  take("request");
  const attributes = (names: readonly string[]): string =>
    names
      .map((name) => [name, take(name)])
      .filter(([, value]) => value)
      .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
      .join("");
  const names = take("propertyName")?.split(",") ?? [];
  const properties = names.map((name) => `<wfs:PropertyName>${escapeHtml(name)}</wfs:PropertyName>`).join("");
  const order = take("sortBy");
  const query = `<wfs:Query${attributes(QUERY_ATTRIBUTES)}>${properties}${filter}${order ? sortElement(order) : ""}</wfs:Query>`;
  const body = `<wfs:GetFeature${attributes(REQUEST_ATTRIBUTES)} ${REQUEST_NAMESPACES}>${query}</wfs:GetFeature>`;
  return { url: address.href, options: { method: "POST", headers: { "Content-Type": "application/xml" }, body } };
}

/** Send the parameters of a long read in the body, where the protocol has a way to do so. */
export function longRead(address: string, protocol: SourceProtocol): ReadRequest | undefined {
  const url = new URL(address);
  if (protocol === "odata") return batchRead(url);
  if (protocol !== "geoservices" && protocol !== "wfs") return undefined;
  const asDocument = protocol === "wfs" ? documentRead(new URL(address)) : undefined;
  if (asDocument) return asDocument;
  const body = new URLSearchParams(url.search);
  url.search = "";
  return { url: url.href, options: { method: "POST", body } };
}
