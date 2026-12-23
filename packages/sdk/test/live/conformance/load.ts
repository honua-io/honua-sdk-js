import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { queryAll } from "@honua/sdk/query";
import { environment, expected } from "../environment.js";
import { idsHash, objectIdField } from "../sources.js";
import { type Scenario, describeError } from "./scenario-run.js";

/** The HTTP client of Node.js reports a cancelled request shortly after the read that it belonged to has ended. */
const REPORT_MS = 100;

type SentRequest = { readonly request: { readonly origin?: unknown } };

/** Knows which requests of this process to the server hold a connection, and tells a read when it sends one. */
function watchConnections() {
  const holding = new Set<unknown>();
  const reads = new AsyncLocalStorage<() => void>();
  const { origin } = new URL(environment.proxyUrl);
  const hold = (message: unknown) => {
    const { request } = message as SentRequest;
    if (String(request.origin) !== origin) return;
    holding.add(request);
    const onSent = reads.getStore();
    if (onSent) queueMicrotask(onSent);
  };
  const letGo = (message: unknown) => void holding.delete((message as SentRequest).request);
  subscribe("undici:request:create", hold);
  subscribe("undici:request:trailers", letGo);
  subscribe("undici:request:error", letGo);
  return {
    get count() {
      return holding.size;
    },
    start: <T>(read: () => Promise<T>, onSent: () => void): Promise<T> => reads.run(onSent, read),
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
  const sent = new Set<number>();
  const reads = Array.from({ length: windowCount }, (_, n) => {
    const controller = new AbortController();
    const query = { orderBy, offset: n * windowSize, limit: windowSize };
    return connections.start(
      () => queryAll(source, query, controller),
      () => {
        sent.add(n);
        if (n % 2) controller.abort();
      },
    );
  });
  const outcomes = await Promise.allSettled(reads);
  await new Promise((resolve) => setTimeout(resolve, REPORT_MS));
  const connectionsInUse = connections.count;
  const evenWindowsIdsSha256 = outcomes.flatMap((outcome, n) => {
    if (n % 2) return [];
    if (outcome.status === "fulfilled") return [idsHash(outcome.value.features)];
    run.problems.push(`window ${n}: ${describeError(outcome.reason)}`);
    return [];
  });
  if (sent.size !== windowCount)
    run.problems.push(`Only ${sent.size} of ${windowCount} reads were seen on the network`);
  run.observe({ evenWindowsIdsSha256, connectionsInUse });
};
