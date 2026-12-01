/**
 * Fluent typed geoprocessing helpers and immutable multi-step chain builder
 * for `HonuaOgcProcesses`.
 *
 * @module
 */

import type { IJobRun, JobResult, JobResultsOptions } from "../contract/jobs.js";
import { HonuaAbortError } from "./errors.js";
import type {
  AnalyticsChainOp,
  AnalyticsOp,
  OgcAnalyticsHelperTuple,
  OgcClusterOptions,
  OgcDensityOptions,
  OgcHotspotOptions,
  OgcNearOptions,
  OgcSpatialJoinOptions,
  OgcSummarizeOptions,
} from "./ogc-processes-analytics.js";
import {
  type CrsReference,
  LayerReference,
  OGC_PROCESS_IDS,
  type OgcJsonObject,
  encodeUtf8Base64,
  formatFieldList,
  formatWireNumber,
  isFeatureCollection,
  validateIdempotencyKey,
} from "./ogc-processes-models.js";
import {
  type CommittedSinkReceipt,
  LayerDestination,
  type LayerDestinationInit,
  type LayerInput,
  type OgcBufferOptions,
  type OgcDissolveOptions,
  type OgcProcessExecutionOptions,
  type OverlayInput,
  type SinkSourceInput,
  buildBufferParams,
  buildManagedPrimaryInputs,
  buildOverlayInputs,
  buildOverlayPrimaryInputs,
  buildSinkInputs,
  coerceLayerInput,
  coerceOverlayInput,
  parseCommittedSinkReceipt,
  resolveBufferRequest,
  resolveDissolveRequest,
} from "./ogc-processes-sink.js";
import type { OgcProcessExecuteRequest, OgcProcessInputs } from "./types.js";
import { combineAbortSignals } from "./wire-shared.js";

export type * from "./ogc-processes-analytics.js";
export * from "./ogc-processes-models.js";
export * from "./ogc-processes-sink.js";

const ANALYTICS_HELPERS: OgcAnalyticsHelperTuple = [
  (input) => ({ input: buildManagedPrimaryInputs(coerceLayerInput(input), "Analytics processes").input }),
  coerceOverlayInput,
  formatFieldList,
  formatWireNumber,
  encodeUtf8Base64,
  isFeatureCollection,
];

const loadAnalytics = () => import("./ogc-processes-analytics.js");

export const CHAIN_ANALYTICS_OPS: readonly AnalyticsChainOp[] = [
  "spatialJoin",
  "summarize",
  "near",
  "cluster",
  "density",
  "hotspot",
];

export const ALL_ANALYTICS_OPS: readonly AnalyticsOp[] = [
  ...CHAIN_ANALYTICS_OPS,
  "zonalStatistics",
  "mapAlgebra",
  "spectralIndex",
  "viewshed",
  "slope",
  "contour",
];

export interface OgcProcessExecutorLike {
  execute<T = unknown>(request: OgcProcessExecuteRequest): Promise<IJobRun<T>>;
}

export interface OgcProcessChainOptions {
  readonly crs?: CrsReference;
  readonly idempotencyPrefix?: string;
  readonly execution?: OgcProcessExecutionOptions;
}

export interface OgcProcessChainStepResult {
  readonly processId: string;
  readonly job: IJobRun<unknown>;
  readonly results: OgcJsonObject;
}

export interface OgcProcessChainRunOptions {
  readonly signal?: AbortSignal;
}

export interface OgcProcessChainRunResult {
  readonly steps: ReadonlyArray<OgcProcessChainStepResult>;
  readonly results: OgcJsonObject;
  readonly lastJob: IJobRun<unknown>;
  readonly jobIds: ReadonlyArray<string>;
  readonly sinkReceipt?: CommittedSinkReceipt;
}

export interface OgcPersistResult {
  readonly job: IJobRun<unknown>;
  readonly results: OgcJsonObject;
  readonly sinkReceipt?: CommittedSinkReceipt;
}

export type OgcPersistDestinationInput = LayerDestination | LayerDestinationInit | string;

type PlannedStepKind = "buffer" | "clip" | "dissolve" | "intersect" | "union" | "erase" | "step" | "persist";

interface PlannedStep {
  readonly kind: PlannedStepKind;
  readonly processId: string;
  readonly params: OgcJsonObject;
  readonly analyticsArgs?: readonly unknown[];
  readonly dissolveOptions?: OgcDissolveOptions;
  readonly destination?: LayerDestination;
  readonly execution?: OgcProcessExecutionOptions;
}

interface ChainState {
  readonly initial: LayerReference;
  readonly crs?: CrsReference;
  readonly options: OgcProcessChainOptions;
  readonly steps: ReadonlyArray<PlannedStep>;
}

const DEFAULT_TARGET_SRID = 4326;

function buildExecuteRequest(
  processId: string,
  inputs: OgcJsonObject,
  execution: OgcProcessExecutionOptions = {},
): OgcProcessExecuteRequest {
  const validatedKey = validateIdempotencyKey(execution.idempotencyKey);
  let headers = execution.headers;
  if (validatedKey !== undefined) {
    const merged = new Headers(execution.headers);
    merged.set("Idempotency-Key", validatedKey);
    headers = merged;
  }
  return {
    processId,
    inputs: inputs as OgcProcessInputs,
    ...(execution.mode !== undefined ? { mode: execution.mode } : {}),
    ...(execution.outputs !== undefined ? { outputs: execution.outputs } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(execution.signal !== undefined ? { signal: execution.signal } : {}),
  };
}

function resolvePollOptions(execution?: OgcProcessExecutionOptions): JobResultsOptions | undefined {
  if (!execution?.pollOptions && !execution?.signal) return undefined;
  const poll = execution.pollOptions;
  const signal = poll?.signal ?? execution.signal;
  return { ...poll, ...(signal ? { signal } : {}) };
}

async function runProcessToOutputs(
  runner: OgcProcessExecutorLike,
  spec: {
    readonly processId: string;
    readonly inputs: OgcJsonObject;
    readonly execution?: OgcProcessExecutionOptions;
  },
): Promise<{ readonly job: IJobRun<unknown>; readonly results: OgcJsonObject }> {
  const job = await runner.execute(buildExecuteRequest(spec.processId, spec.inputs, spec.execution));
  const resolved: JobResult<unknown> = await job.results(resolvePollOptions(spec.execution));
  return { job, results: resolved.outputs };
}

function coerceDestination(destination: OgcPersistDestinationInput, crs?: CrsReference): LayerDestination {
  if (destination instanceof LayerDestination) return destination;
  if (typeof destination === "string") {
    return new LayerDestination({
      layer: destination,
      targetSrid: crs?.srid ?? DEFAULT_TARGET_SRID,
    });
  }
  return new LayerDestination(destination);
}

function resolveStepExecution(
  step: PlannedStep,
  chainOptions: OgcProcessChainOptions,
  stepIndex: number,
): OgcProcessExecutionOptions {
  const base = step.execution ?? chainOptions.execution ?? {};
  if (step.execution?.idempotencyKey !== undefined) return base;
  const prefix = validateIdempotencyKey(chainOptions.idempotencyPrefix ?? chainOptions.execution?.idempotencyKey);
  if (!prefix) return base;
  return { ...base, idempotencyKey: `${prefix}-${stepIndex}-${step.kind}` };
}

const OVERLAY_STEP_KINDS: ReadonlySet<PlannedStepKind> = new Set(["clip", "intersect", "union", "erase"]);
const NOOP = (): void => {};

function snapshotDissolveOptions(options: OgcDissolveOptions): OgcDissolveOptions {
  const fields = formatFieldList(options.fields);
  return {
    ...(fields !== undefined ? { fields } : {}),
    ...(options.unit !== undefined ? { unit: options.unit } : {}),
  };
}

function applyRunSignal(
  execution: OgcProcessExecutionOptions,
  runSignal: AbortSignal | undefined,
): { readonly execution: OgcProcessExecutionOptions; readonly cleanup: () => void } {
  if (!runSignal) return { execution, cleanup: NOOP };
  const execMerged = combineAbortSignals(execution.signal, runSignal);
  const pollSignal = execution.pollOptions?.signal;
  const pollMerged = pollSignal ? combineAbortSignals(pollSignal, runSignal) : undefined;
  const pollOptions =
    pollMerged && execution.pollOptions
      ? { ...execution.pollOptions, signal: pollMerged.signal }
      : execution.pollOptions;
  return {
    execution: { ...execution, signal: execMerged.signal, ...(pollOptions ? { pollOptions } : {}) },
    cleanup: () => {
      execMerged.dispose();
      pollMerged?.dispose();
    },
  };
}

async function resolveStepRequest(
  layer: LayerReference,
  step: PlannedStep,
): Promise<{ readonly processId: string; readonly inputs: OgcJsonObject }> {
  if (step.analyticsArgs) {
    return (await loadAnalytics()).buildAnalyticsJob(step.processId as AnalyticsOp, ANALYTICS_HELPERS, [
      layer,
      ...step.analyticsArgs,
    ]);
  }
  const params = step.params;
  if (step.kind === "persist" && step.destination) {
    return { processId: step.processId, inputs: buildSinkInputs(layer, step.destination) };
  }
  if (step.kind === "buffer") {
    return resolveBufferRequest(layer, params);
  }
  if (step.kind === "dissolve") {
    return resolveDissolveRequest(layer, step.dissolveOptions);
  }
  if (OVERLAY_STEP_KINDS.has(step.kind)) {
    return { processId: step.processId, inputs: { ...buildOverlayPrimaryInputs(layer), ...params } };
  }
  return { processId: step.processId, inputs: { ...layer.toInputs(), ...params } };
}

async function executeChainStep(
  runner: OgcProcessExecutorLike,
  layer: LayerReference,
  stepSpec: {
    readonly step: PlannedStep;
    readonly chainOptions: OgcProcessChainOptions;
    readonly stepIndex: number;
    readonly runSignal?: AbortSignal;
  },
): Promise<OgcProcessChainStepResult> {
  if (stepSpec.runSignal?.aborted) throw new HonuaAbortError();
  const resolved = await resolveStepRequest(layer, stepSpec.step);
  const { execution, cleanup } = applyRunSignal(
    resolveStepExecution(stepSpec.step, stepSpec.chainOptions, stepSpec.stepIndex),
    stepSpec.runSignal,
  );
  try {
    const outcome = await runProcessToOutputs(runner, {
      processId: resolved.processId,
      inputs: resolved.inputs,
      execution,
    });
    return { processId: resolved.processId, job: outcome.job, results: outcome.results };
  } finally {
    cleanup();
  }
}

function createInitialChainState(input: LayerInput, options: OgcProcessChainOptions = {}): ChainState {
  if (options.idempotencyPrefix !== undefined && options.execution?.idempotencyKey !== undefined) {
    throw new RangeError("Supply either idempotencyPrefix or execution.idempotencyKey on chain options, not both.");
  }
  validateIdempotencyKey(options.idempotencyPrefix);
  validateIdempotencyKey(options.execution?.idempotencyKey);
  const initial = coerceLayerInput(input, options.crs);
  const initialCrs = initial.outputCrs ?? initial.crs;
  if (options.crs && initialCrs && !options.crs.equals(initialCrs)) {
    throw new RangeError(
      `Chain options crs (${options.crs.code}) conflicts with input LayerReference crs (${initialCrs.code}).`,
    );
  }
  return {
    initial,
    crs: initialCrs ?? options.crs,
    options,
    steps: [],
  };
}

export class HonuaOgcProcessChain {
  private readonly runner: OgcProcessExecutorLike;
  private readonly state: ChainState;

  public constructor(runner: OgcProcessExecutorLike, state: ChainState) {
    this.runner = runner;
    this.state = state;
  }

  private append(step: PlannedStep): HonuaOgcProcessChain {
    return new HonuaOgcProcessChain(this.runner, {
      ...this.state,
      steps: [...this.state.steps, step],
    });
  }

  public buffer(distance: number, options: OgcBufferOptions = {}): HonuaOgcProcessChain {
    return this.append({
      kind: "buffer",
      processId: OGC_PROCESS_IDS.buffer,
      params: buildBufferParams(distance, options),
      execution: options.execution,
    });
  }

  public clip(clipLayer: OverlayInput, options?: OgcProcessExecutionOptions): HonuaOgcProcessChain {
    return this.append({
      kind: "clip",
      processId: OGC_PROCESS_IDS.clip,
      params: { clip: coerceOverlayInput(clipLayer) },
      execution: options,
    });
  }

  public dissolve(options: OgcDissolveOptions = {}): HonuaOgcProcessChain {
    return this.append({
      kind: "dissolve",
      processId: OGC_PROCESS_IDS.dissolve,
      params: {},
      dissolveOptions: snapshotDissolveOptions(options),
      execution: options.execution,
    });
  }

  public intersect(overlayLayer: OverlayInput, options?: OgcProcessExecutionOptions): HonuaOgcProcessChain {
    return this.append({
      kind: "intersect",
      processId: OGC_PROCESS_IDS.intersect,
      params: { overlay: coerceOverlayInput(overlayLayer) },
      execution: options,
    });
  }

  public union(overlayLayer: OverlayInput, options?: OgcProcessExecutionOptions): HonuaOgcProcessChain {
    return this.append({
      kind: "union",
      processId: OGC_PROCESS_IDS.union,
      params: { overlay: coerceOverlayInput(overlayLayer) },
      execution: options,
    });
  }

  public erase(eraseLayer: OverlayInput, options?: OgcProcessExecutionOptions): HonuaOgcProcessChain {
    return this.append({
      kind: "erase",
      processId: OGC_PROCESS_IDS.erase,
      params: { erase: coerceOverlayInput(eraseLayer) },
      execution: options,
    });
  }

  public declare spatialJoin: (joinLayer: OverlayInput, options?: OgcSpatialJoinOptions) => HonuaOgcProcessChain;
  public declare summarize: (options?: OgcSummarizeOptions) => HonuaOgcProcessChain;
  public declare near: (nearLayer: OverlayInput, options?: OgcNearOptions) => HonuaOgcProcessChain;
  public declare cluster: (options?: OgcClusterOptions) => HonuaOgcProcessChain;
  public declare density: (options: OgcDensityOptions) => HonuaOgcProcessChain;
  public declare hotspot: (options: OgcHotspotOptions) => HonuaOgcProcessChain;

  public gpStep(op: AnalyticsChainOp, analyticsArgs: unknown[]): HonuaOgcProcessChain {
    const last = analyticsArgs[analyticsArgs.length - 1] as { execution?: OgcProcessExecutionOptions } | undefined;
    return this.append({ kind: "step", processId: op, params: {}, analyticsArgs, execution: last?.execution });
  }

  static {
    const proto = HonuaOgcProcessChain.prototype as unknown as Record<string, unknown>;
    for (const op of CHAIN_ANALYTICS_OPS) {
      proto[op] = function (this: HonuaOgcProcessChain, ...args: unknown[]) {
        return this.gpStep(op, args);
      };
    }
  }

  public step(
    processId: string,
    inputs: Readonly<Record<string, unknown>> = {},
    options?: OgcProcessExecutionOptions,
  ): HonuaOgcProcessChain {
    return this.append({
      kind: "step",
      processId,
      params: { ...inputs },
      execution: options,
    });
  }

  public persist(destination: OgcPersistDestinationInput, options?: OgcProcessExecutionOptions): HonuaOgcProcessChain {
    return this.append({
      kind: "persist",
      processId: OGC_PROCESS_IDS.persist,
      params: {},
      destination: coerceDestination(destination, this.state.crs),
      execution: options,
    });
  }

  public async run(options?: OgcProcessChainRunOptions): Promise<OgcProcessChainRunResult> {
    if (this.state.steps.length === 0) {
      throw new RangeError("HonuaOgcProcessChain has no steps to run.");
    }
    const runSignal = options?.signal;
    if (runSignal?.aborted) throw new HonuaAbortError();
    let layer = this.state.initial;
    const completed: OgcProcessChainStepResult[] = [];
    let sinkReceipt: CommittedSinkReceipt | undefined;
    for (let index = 0; index < this.state.steps.length; index += 1) {
      const step = this.state.steps[index] as PlannedStep;
      const stepResult = await executeChainStep(this.runner, layer, {
        step,
        chainOptions: this.state.options,
        stepIndex: index + 1,
        runSignal,
      });
      completed.push(stepResult);
      if (step.kind === "persist") {
        sinkReceipt = parseCommittedSinkReceipt(stepResult.results) ?? sinkReceipt;
      } else if (index < this.state.steps.length - 1) {
        layer = LayerReference.fromResult(stepResult.results, { crs: this.state.crs });
      }
    }
    const lastStep = completed[completed.length - 1] as OgcProcessChainStepResult;
    return {
      steps: completed,
      results: lastStep.results,
      lastJob: lastStep.job,
      jobIds: completed.map((entry) => entry.job.id),
      ...(sinkReceipt ? { sinkReceipt } : {}),
    };
  }
}

export async function runFluentBuffer(
  runner: OgcProcessExecutorLike,
  input: LayerInput,
  params: { readonly distance: number; readonly options?: OgcBufferOptions },
): Promise<OgcJsonObject> {
  const layer = coerceLayerInput(input);
  const { processId, inputs } = resolveBufferRequest(layer, buildBufferParams(params.distance, params.options));
  return (await runProcessToOutputs(runner, { processId, inputs, execution: params.options?.execution })).results;
}

export async function runFluentDissolve(
  runner: OgcProcessExecutorLike,
  input: LayerInput,
  options: OgcDissolveOptions = {},
): Promise<OgcJsonObject> {
  const layer = coerceLayerInput(input);
  const { processId, inputs } = resolveDissolveRequest(layer, options);
  return (await runProcessToOutputs(runner, { processId, inputs, execution: options.execution })).results;
}

export type OgcOverlayKind = "clip" | "intersect" | "union" | "erase";

const OVERLAY_SPECS: Readonly<Record<OgcOverlayKind, { readonly processId: string; readonly key: string }>> = {
  clip: { processId: OGC_PROCESS_IDS.clip, key: "clip" },
  intersect: { processId: OGC_PROCESS_IDS.intersect, key: "overlay" },
  union: { processId: OGC_PROCESS_IDS.union, key: "overlay" },
  erase: { processId: OGC_PROCESS_IDS.erase, key: "erase" },
};

export async function runFluentOverlay(
  runner: OgcProcessExecutorLike,
  spec: {
    readonly kind: OgcOverlayKind;
    readonly input: LayerInput;
    readonly overlay: OverlayInput;
    readonly execution?: OgcProcessExecutionOptions;
  },
): Promise<OgcJsonObject> {
  const { processId, key } = OVERLAY_SPECS[spec.kind];
  const inputs = buildOverlayInputs(spec.input, key, spec.overlay);
  return (await runProcessToOutputs(runner, { processId, inputs, execution: spec.execution })).results;
}

export async function runFluentAnalytics(
  runner: OgcProcessExecutorLike,
  op: AnalyticsOp,
  args: readonly unknown[],
): Promise<OgcJsonObject> {
  const job = (await loadAnalytics()).buildAnalyticsJob(op, ANALYTICS_HELPERS, args);
  return (await runProcessToOutputs(runner, job)).results;
}

export async function runFluentPersistLayer(
  runner: OgcProcessExecutorLike,
  source: SinkSourceInput,
  params: { readonly destination: OgcPersistDestinationInput; readonly options?: OgcProcessExecutionOptions },
): Promise<OgcPersistResult> {
  const destination = coerceDestination(params.destination);
  const inputs = buildSinkInputs(source, destination);
  const outcome = await runProcessToOutputs(runner, {
    processId: OGC_PROCESS_IDS.persist,
    inputs,
    execution: params.options,
  });
  const sinkReceipt = parseCommittedSinkReceipt(outcome.results);
  return { ...outcome, ...(sinkReceipt ? { sinkReceipt } : {}) };
}

export function createOgcProcessChain(
  runner: OgcProcessExecutorLike,
  input: LayerInput,
  options?: OgcProcessChainOptions,
): HonuaOgcProcessChain {
  return new HonuaOgcProcessChain(runner, createInitialChainState(input, options));
}
