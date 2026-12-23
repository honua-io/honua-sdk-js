import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { queryAll } from "@honua/sdk/query";
import { environment, expected } from "../environment.js";
import { idsHash, objectIdField } from "../sources.js";
import { type Scenario, describeError } from "./scenario-run.js";

const SETTLE_MS = 5_000;
const POLL_MS = 50;

type SentRequest = { readonly request: { readonly origin?: unknown } };

/** Counts the requests of this process to the server that still hold a connection. */
function watchConnections() {
  const holding = new Set<unknown>();
  const { origin } = new URL(environment.proxyUrl);
  const hold = (message: unknown) => {
    const { request } = message as SentRequest;
    if (String(request.origin) === origin) holding.add(request);
  };
  const letGo = (message: unknown) => void holding.delete((message as SentRequest).request);
  subscribe("undici:request:create", hold);
  subscribe("undici:request:trailers", letGo);
  subscribe("undici:request:error", letGo);
  return {
    get count() {
      return holding.size;
    },
    async settle() {
      const end = performance.now() + SETTLE_MS;
      while (holding.size && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    },
    [Symbol.dispose]() {
      unsubscribe("undici:request:create", hold);
      unsubscribe("undici:request:trailers", letGo);
      unsubscribe("undici:request:error", letGo);
    },
  };
}

export const shareClient: Scenario = async (run) => {
  const { windowCount, windowSize } = expected.queries.windows64;
  using connections = watchConnections();
  const source = await run.open("points_50k");
  const orderBy = [{ field: objectIdField(run.transport) }];
  let mostAtOnce = 0;
  const reads = Array.from({ length: windowCount }, (_, n) => {
    const controller = new AbortController();
    const page = queryAll(source, { orderBy, offset: n * windowSize, limit: windowSize }, controller);
    if (n % 2) controller.abort();
    return page.finally(() => {
      mostAtOnce = Math.max(mostAtOnce, connections.count);
    });
  });
  const outcomes = await Promise.allSettled(reads);
  await connections.settle();
  const evenWindowsIdsSha256 = outcomes.flatMap((outcome, n) => {
    if (n % 2) return [];
    if (outcome.status === "fulfilled") return [idsHash(outcome.value.features)];
    run.problems.push(`window ${n}: ${describeError(outcome.reason)}`);
    return [];
  });
  if (!mostAtOnce) run.problems.push("No connection was seen while the reads ran, so the count proves nothing");
  run.observe({ evenWindowsIdsSha256, connectionsInUse: connections.count });
};
