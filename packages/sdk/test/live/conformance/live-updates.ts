import type { FeatureDelta, HonuaStream } from "@honua/sdk";
import { LAYERS, SERVICE, storedRows } from "../environment.js";
import { type Fault, type LoggedRequest, armFault, proxyLog } from "../fault-proxy.js";
import { type Scenario, type ScenarioRun, describeError } from "./scenario-run.js";

const UPDATES = 100;
const UPDATES_BEFORE_RECONNECT = 90;
const CUT_AFTER = [30, 60];
const REFUSALS = 5;
const RECONNECT_MS = 90_000;
const DELIVERY_MS = 20_000;
const POLL_MS = 100;

const STREAM = { path: /\/streaming\/features$/ };
const isStream = ({ path }: LoggedRequest) => STREAM.path.test(path);

async function waitUntil(isDone: () => boolean, longestMs: number): Promise<boolean> {
  const end = performance.now() + longestMs;
  while (!isDone() && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  return isDone();
}

/** Everything that a subscriber hears until the stream is closed. */
class Subscriber {
  readonly changes: FeatureDelta[] = [];
  /** Settles with the error that ended the stream, or without one when it was closed. */
  readonly finished: Promise<unknown>;
  #connections = 0;

  constructor(readonly stream: HonuaStream) {
    stream.on("state", ({ data }) => {
      if (data.state === "live") this.#connections += 1;
    });
    this.finished = this.#listen().catch((error: unknown) => error);
  }

  async #listen(): Promise<void> {
    for await (const { data } of this.stream) this.changes.push(data);
  }

  get connections(): number {
    return this.#connections;
  }

  get gapNotices(): number {
    return this.changes.filter(({ kind }) => kind === "reset").length;
  }

  /** The names in the rows that changed. A change without a row has none. */
  get names(): (string | undefined)[] {
    return this.changes
      .filter(({ kind }) => kind !== "reset")
      .map(({ feature }) => (feature?.properties as { readonly name?: string } | undefined)?.name);
  }
}

/** Seconds before each attempt to connect after the last cut: from the cut, and then from each refusal. */
function reconnectDelays(log: readonly LoggedRequest[]): number[] {
  const cuts = log.filter(({ outcome }) => outcome === "stream-cut");
  if (cuts.length !== CUT_AFTER.length) throw new Error(`The proxy cut the stream ${cuts.length} times`);
  let endedAt = cuts[cuts.length - 1].at;
  return log.slice(log.indexOf(cuts[cuts.length - 1]) + 1).flatMap(({ event, at }) => {
    if (event === "request") return [at - endedAt];
    endedAt = at;
    return [];
  });
}

async function armOutages(nameOf: (update: number) => string): Promise<void> {
  const match = { path: STREAM.path.source };
  const cuts = CUT_AFTER.map((n): Fault => ({ kind: "cut", afterEvents: 1, eventText: nameOf(n), match }));
  for (const fault of [...cuts, { kind: "refuse", times: REFUSALS, match } as const]) await armFault(fault);
}

async function updateRows(run: ScenarioRun, names: readonly string[], ids: readonly number[]): Promise<void> {
  const layer = run.connect().layer(SERVICE, LAYERS.editable);
  for (const [i, name] of names.entries()) {
    const { updates } = await layer.applyEdits({ updates: [{ type: "Feature", id: ids[i], properties: { name } }] });
    if (!updates[0]?.success) throw new Error(`The server refused "${name}"`);
  }
}

export const followChanges: Scenario = async (run) => {
  const round = crypto.randomUUID();
  const nameOf = (update: number) => `update ${String(update).padStart(3, "0")} of ${round}`;
  const names = Array.from({ length: UPDATES }, (_, i) => nameOf(i + 1));
  const ids = (await storedRows("editable")).map(({ attributes }) => Number(attributes.objectid));
  await armOutages(nameOf);
  const subscriber = new Subscriber(run.connect().layer(SERVICE, LAYERS.editable).stream());
  if (!(await waitUntil(() => subscriber.connections === 1, DELIVERY_MS))) throw new Error("The stream never opened");

  await updateRows(run, names.slice(0, UPDATES_BEFORE_RECONNECT), ids);
  if (!(await waitUntil(() => subscriber.connections > CUT_AFTER.length, RECONNECT_MS)))
    run.problems.push("The stream did not connect again after the refusals");
  const late = names.slice(UPDATES_BEFORE_RECONNECT);
  await updateRows(run, late, ids.slice(UPDATES_BEFORE_RECONNECT));
  await waitUntil(() => late.every((name) => subscriber.names.includes(name)), DELIVERY_MS);
  await subscriber.stream.close();
  const failure = await subscriber.finished;
  if (failure) run.problems.push(`stream: ${describeError(failure)}`);

  const received = subscriber.names;
  const distinct = new Set(received);
  const delays = reconnectDelays((await proxyLog()).filter(isStream));
  run.observe({
    distinctChangeCount: names.filter((name) => distinct.has(name)).length,
    unknownChangeCount: received.filter((name) => !name || !names.includes(name)).length,
    changesAfterReconnectCount: late.filter((name) => distinct.has(name)).length,
    gapNoticeCount: subscriber.gapNotices,
    reconnectAttemptCount: delays.length,
    reconnectDelays: delays,
  });
};
