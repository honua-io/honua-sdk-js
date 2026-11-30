/**
 * Native `honua gp execute` and `honua gp job` verbs over the SDK's OGC API -
 * Processes client. Every other `honua gp` verb belongs to the separately
 * installed devkit, which never talks to a server.
 *
 * @packageDocumentation
 */

import {
  HonuaJobPollTimeoutError,
  type IJobRun,
  type JobError,
  type JobProgress,
  type JobStatus,
  isJobTerminal,
} from "../../contract/jobs.js";
import { HonuaJobFailedError } from "../../core/job-run-errors.js";
import type { HonuaOgcProcesses } from "../../core/ogc-processes.js";
import type { HonuaOgcProcessDescription, OgcProcessInputs } from "../../core/types.js";
import type { ParsedArgs } from "../args.js";
import { ArgError, getArray, getBoolean, getNumber, getString, readJsonObjectFlag } from "../args.js";
import { createClient } from "../client.js";
import { type CommandContext, CommandExitError } from "../command.js";
import { printLine, renderDetail, renderJson } from "../output.js";

/** Format tag of every native `honua gp --json` document (`schemas/honua-gp-job-output.v1.json`). */
export const GP_JOB_OUTPUT_FORMAT = "honua.gp-job-output.v1";

/** `honua gp` verbs this CLI runs against a server instead of delegating to the devkit. */
export const NATIVE_GP_VERBS: ReadonlySet<string> = new Set(["execute", "job"]);

/** Exit codes for job outcomes that are not success; usage and validation errors exit 2. */
export const GP_EXIT_CODES = { failed: 1, timeout: 124, interrupted: 130 } as const;

const DEFAULT_DEADLINE_MS = 300_000;
const UNKNOWN_PROCESS_ID = "unknown";

const GP_USAGE = `Usage:
  honua gp execute <processId> [--inputs <json|@file>] [--input <name>=<value> ...] [--mode async|sync] [--wait] [--timeout-ms <ms>] [--json]
  honua gp job status <jobId> [--json]
  honua gp job results <jobId> [--timeout-ms <ms>] [--json]
  honua gp job cancel <jobId> --yes [--json]`;

type GpVerb = "execute" | "status" | "results" | "cancel";

/** Terminal or observed state a native GP document reports. */
export type GpJobOutcome = JobStatus | "timeout" | "interrupted";

/** The `--json` document every native GP verb prints. */
export interface GpJobDocument {
  readonly format: typeof GP_JOB_OUTPUT_FORMAT;
  readonly verb: GpVerb;
  readonly processId?: string;
  readonly jobId?: string;
  readonly status: JobStatus;
  readonly outcome: GpJobOutcome;
  readonly progress?: JobProgress;
  readonly outputs?: Record<string, unknown>;
  readonly error?: JobError;
}

interface DeadlineFetchScope {
  readonly fetchFn: typeof fetch;
  set(signal: AbortSignal | undefined): void;
}

function createDeadlineFetchScope(): DeadlineFetchScope {
  let activeSignal: AbortSignal | undefined;
  const fetchFn: typeof fetch = (input, init) => {
    const baseFetch = globalThis.fetch.bind(globalThis);
    if (!activeSignal) return baseFetch(input, init);
    const signal = init?.signal ? AbortSignal.any([init.signal, activeSignal]) : activeSignal;
    return baseFetch(input, { ...init, signal });
  };
  return {
    fetchFn,
    set(signal) {
      activeSignal = signal;
    },
  };
}

/** Entry point for `honua gp execute|job ...`. */
export async function gpProcessCommand(parsed: ParsedArgs, ctx: CommandContext): Promise<void> {
  const [verb, ...rest] = parsed.positionals;
  const deadlineScope = createDeadlineFetchScope();
  const processes = (): HonuaOgcProcesses => createClient({ ...ctx, fetchFn: deadlineScope.fetchFn }).ogcProcesses();
  if (verb === "execute") {
    await executeProcess({ positionals: rest, flags: parsed.flags }, processes(), deadlineScope);
    return;
  }
  if (verb === "job") {
    await jobCommand({ positionals: rest, flags: parsed.flags }, processes(), deadlineScope);
    return;
  }
  throw new ArgError(GP_USAGE);
}

async function executeProcess(
  parsed: ParsedArgs,
  processes: HonuaOgcProcesses,
  deadlineScope: DeadlineFetchScope,
): Promise<void> {
  const processId = parsed.positionals[0];
  if (!processId) throw new ArgError(GP_USAGE);
  const mode = executionMode(parsed);
  const deadlineMs = deadlineOf(parsed);
  const inputs = parseProcessInputs(parsed);
  const description = await processes.describe(processId);
  assertInputsMatchDescription(processId, inputs, description);
  const run = await processes.execute({
    processId,
    inputs,
    ...(mode ? { mode } : {}),
  });
  const awaitTerminal = getBoolean(parsed, "wait") || isJobTerminal(run.status);
  const document = awaitTerminal
    ? await awaitJobDocument("execute", run, { deadlineMs, deadlineScope })
    : snapshotDocument("execute", run);
  report(parsed, document);
}

async function jobCommand(
  parsed: ParsedArgs,
  processes: HonuaOgcProcesses,
  deadlineScope: DeadlineFetchScope,
): Promise<void> {
  const [action, jobId] = parsed.positionals;
  if (!jobId) throw new ArgError(GP_USAGE);
  const run = processes.job(jobId);
  switch (action) {
    case "status": {
      const { error } = await run.poll();
      report(parsed, { ...snapshotDocument("status", run), ...(error ? { error } : {}) });
      return;
    }
    case "results":
      report(parsed, await awaitJobDocument("results", run, { deadlineMs: deadlineOf(parsed), deadlineScope }));
      return;
    case "cancel":
      if (!getBoolean(parsed, "yes")) {
        throw new ArgError("honua gp job cancel dismisses a server job. Re-run with --yes.");
      }
      await run.cancel();
      report(parsed, snapshotDocument("cancel", run));
      return;
    default:
      throw new ArgError(GP_USAGE);
  }
}

function executionMode(parsed: ParsedArgs): "async" | "sync" | undefined {
  const mode = getString(parsed, "mode");
  if (mode === undefined || mode === "async" || mode === "sync") return mode;
  throw new ArgError("--mode must be async or sync.");
}

function deadlineOf(parsed: ParsedArgs): number {
  const timeoutMs = getNumber(parsed, "timeout-ms");
  if (timeoutMs === undefined) return DEFAULT_DEADLINE_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new ArgError("--timeout-ms must be a positive integer.");
  return timeoutMs;
}

/** Merge `--inputs <json|@file>` with repeated `--input name=value`; a value that parses as JSON is used as JSON. */
export function parseProcessInputs(parsed: ParsedArgs): OgcProcessInputs {
  const inputs: Record<string, unknown> = { ...inputsFlag(getString(parsed, "inputs")) };
  for (const pair of getArray(parsed, "input")) {
    const separator = pair.indexOf("=");
    if (separator <= 0) throw new ArgError(`--input expects <name>=<value>, got "${pair}".`);
    inputs[pair.slice(0, separator)] = jsonOrText(pair.slice(separator + 1));
  }
  return inputs as OgcProcessInputs;
}

function inputsFlag(raw: string | undefined): Record<string, unknown> {
  return raw === undefined ? {} : readJsonObjectFlag(raw, "inputs");
}

function jsonOrText(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Refuse unknown inputs and missing required inputs against the server's own process description. */
export function assertInputsMatchDescription(
  processId: string,
  inputs: OgcProcessInputs,
  description: HonuaOgcProcessDescription,
): void {
  const declared = description.inputs ?? {};
  const unknown = Object.keys(inputs).filter((name) => !Object.hasOwn(declared, name));
  const missing = Object.entries(declared)
    .filter(([name, spec]) => requiredInput(spec) && !Object.hasOwn(inputs, name))
    .map(([name]) => name);
  const problems = [
    ...(unknown.length > 0 ? [`unknown input(s) ${unknown.join(", ")}`] : []),
    ...(missing.length > 0 ? [`missing required input(s) ${missing.join(", ")}`] : []),
  ];
  if (problems.length > 0) {
    throw new ArgError(`Process ${processId} refused before submission: ${problems.join("; ")}.`);
  }
}

function requiredInput(spec: Record<string, unknown>): boolean {
  const minOccurs = spec.minOccurs;
  return minOccurs === undefined || (typeof minOccurs === "number" && minOccurs > 0);
}

async function awaitJobDocument(
  verb: GpVerb,
  run: IJobRun,
  wait: { readonly deadlineMs: number; readonly deadlineScope: DeadlineFetchScope },
): Promise<GpJobDocument> {
  const interrupt = new AbortController();
  const deadline = new AbortController();
  const onInterrupt = () => interrupt.abort();
  const timer = setTimeout(() => deadline.abort(new Error("gp job wait deadline elapsed")), wait.deadlineMs);
  process.once("SIGINT", onInterrupt);
  wait.deadlineScope.set(deadline.signal);
  try {
    const { outputs } = await run.results({ deadlineMs: wait.deadlineMs, signal: interrupt.signal });
    return { ...snapshotDocument(verb, run), outcome: "successful", outputs };
  } catch (error) {
    if (deadline.signal.aborted && !interrupt.signal.aborted && !(error instanceof HonuaJobPollTimeoutError)) {
      return { ...snapshotDocument(verb, run), status: run.status, outcome: "timeout" };
    }
    return failureDocument(verb, run, error);
  } finally {
    wait.deadlineScope.set(undefined);
    clearTimeout(timer);
    process.removeListener("SIGINT", onInterrupt);
  }
}

function failureDocument(verb: GpVerb, run: IJobRun, error: unknown): GpJobDocument {
  const base = snapshotDocument(verb, run);
  if (error instanceof HonuaJobPollTimeoutError) {
    return { ...base, status: error.lastStatus, outcome: error.reason === "aborted" ? "interrupted" : "timeout" };
  }
  if (error instanceof HonuaJobFailedError) {
    return {
      ...base,
      status: error.status,
      outcome: error.status,
      error: { code: error.errorCode ?? "JobFailed", message: error.message, details: error.details },
    };
  }
  throw error;
}

function snapshotDocument(verb: GpVerb, run: IJobRun): GpJobDocument {
  return {
    format: GP_JOB_OUTPUT_FORMAT,
    verb,
    ...(run.type !== UNKNOWN_PROCESS_ID ? { processId: run.type } : {}),
    ...(run.id ? { jobId: run.id } : {}),
    status: run.status,
    outcome: run.status,
    ...(run.progress ? { progress: run.progress } : {}),
  };
}

function report(parsed: ParsedArgs, document: GpJobDocument): void {
  printLine(getBoolean(parsed, "json") ? renderJson(document) : renderJobDetail(document));
  const exitCode = exitCodeFor(document);
  if (exitCode !== 0) throw new CommandExitError(exitCode, outcomeMessage(document));
}

function renderJobDetail(document: GpJobDocument): string {
  return renderDetail(
    {
      process: document.processId ?? "(not reported)",
      jobId: document.jobId ?? "(synchronous)",
      status: document.status,
      outcome: document.outcome,
      ...(document.progress?.percent !== undefined ? { progress: `${document.progress.percent}%` } : {}),
      ...(document.outputs ? { outputs: JSON.stringify(document.outputs) } : {}),
      ...(document.error ? { error: `${document.error.code}: ${document.error.message}` } : {}),
    },
    { title: `Geoprocessing ${document.verb}` },
  );
}

function exitCodeFor({ verb, outcome }: GpJobDocument): number {
  if (outcome === "timeout") return GP_EXIT_CODES.timeout;
  if (outcome === "interrupted") return GP_EXIT_CODES.interrupted;
  if (outcome === "failed") return GP_EXIT_CODES.failed;
  if (verb === "cancel") return outcome === "dismissed" ? 0 : GP_EXIT_CODES.failed;
  if (outcome === "dismissed") return GP_EXIT_CODES.failed;
  return 0;
}

function outcomeMessage(document: GpJobDocument): string {
  const job = document.jobId ?? document.processId ?? "(synchronous)";
  switch (document.outcome) {
    case "timeout":
      return `Job ${job} did not finish before the deadline; it is still ${document.status} on the server. Check it with honua gp job status ${job}, or dismiss it with honua gp job cancel ${job} --yes.`;
    case "accepted":
    case "running":
      return `Dismissal of job ${job} was not confirmed; it is still ${document.status} on the server.`;
    case "interrupted":
      return `Stopped waiting for job ${job}; it is still ${document.status} on the server.`;
    default:
      return document.verb === "cancel"
        ? `Job ${job} had already ended ${document.status}; nothing was dismissed.`
        : `Job ${job} ended ${document.status}.`;
  }
}
