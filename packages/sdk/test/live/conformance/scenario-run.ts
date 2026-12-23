import { type HonuaClient, type HonuaOptions, type HonuaSource, isHonuaError } from "@honua/sdk";
import type { LayerName } from "../environment.js";
import { type Transport, connect, openLayer } from "../sources.js";

export type Parameters = Readonly<Record<string, string | number>>;
export type Observations = Record<string, unknown>;

export interface ScenarioCase {
  readonly scenario: string;
  readonly transport: string;
  readonly parameters: Parameters;
}

export const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/** One run of one scenario: what it observed, and what kept it from observing the rest. */
export class ScenarioRun {
  readonly observations: Observations = {};
  readonly problems: string[] = [];
  readonly notes: string[] = [];
  readonly #clients: HonuaClient[] = [];

  constructor(readonly scenarioCase: ScenarioCase) {}

  get parameters(): Parameters {
    return this.scenarioCase.parameters;
  }

  /** The transport of a scenario that reads or edits a layer through a source. */
  get transport(): Transport {
    return this.scenarioCase.transport as Transport;
  }

  observe(values: Observations): void {
    Object.assign(this.observations, values);
  }

  /** Keep going after a failed step, so that one fault does not hide what the other steps observe. */
  async step(name: string, action: () => Promise<Observations | undefined>): Promise<void> {
    try {
      this.observe((await action()) ?? {});
    } catch (error) {
      this.problems.push(`${name}: ${describeError(error)}`);
    }
  }

  connect(options?: HonuaOptions): HonuaClient {
    const client = connect(options);
    this.#clients.push(client);
    return client;
  }

  open(layer: LayerName, client = this.connect()): Promise<HonuaSource> {
    return openLayer({ transport: this.transport, layer, client });
  }

  async dispose(): Promise<void> {
    await Promise.all(this.#clients.map((client) => client.dispose()));
  }
}

export type Scenario = (run: ScenarioRun) => Promise<void>;

export async function raisesTypedError(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return false;
  } catch (error) {
    return isHonuaError(error);
  }
}
