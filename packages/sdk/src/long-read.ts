import type { ReadRequest } from "./read-request.js";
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
  const url = (address.pathname.slice(root.length + 1) + address.search).replaceAll("+", "%20");
  const body = JSON.stringify({ requests: [{ id: "1", method: "GET", url }] });
  return {
    url: `${address.origin}${root}/$batch`,
    options: { method: "POST", headers: { "Content-Type": "application/json" }, body },
    unwrap: unwrapBatch,
  };
}

/** Send the parameters of a long read in the body, where the protocol has a way to do so. */
export function longRead(address: string, protocol: SourceProtocol): ReadRequest | undefined {
  const url = new URL(address);
  if (protocol === "odata") return batchRead(url);
  if (protocol !== "geoservices" && protocol !== "wfs") return undefined;
  const body = new URLSearchParams(url.search);
  url.search = "";
  return { url: url.href, options: { method: "POST", body } };
}
