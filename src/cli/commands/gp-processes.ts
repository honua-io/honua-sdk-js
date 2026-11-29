/**
 * Native `honua gp execute` and `honua gp job` verbs over the SDK's OGC API -
 * Processes client. Every other `honua gp` verb belongs to the separately
 * installed devkit, which never talks to a server.
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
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
import { ArgError, getArray, getBoolean, getNumber, getString } from "../args.js";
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

/** Entry point for `honua gp execute|job ...`. */
export async function gpProcessCommand(parsed: ParsedArgs, ctx: CommandContext): Promise<void> {
  const [verb, ...rest] = parsed.positionals;
  const processes = (): HonuaOgcProcesses => createClient(ctx).ogcProcesses();
  if (verb === "execute") {
    await executeProcess({ positionals: rest, flags: parsed.flags }, processes());
    return;
  }
  if (verb === "job") {
    await jobCommand({ positionals: rest, flags: parsed.flags }, processes());
    return;
  }
  throw new ArgError(GP_USAGE);
}

async function executeProcess(parsed: ParsedArgs, processes: HonuaOgcProcesses): Promise<void> {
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
    ? await awaitJobDocument("execute", run, deadlineMs)
    : snapshotDocument("execute", run);
  report(parsed, document);
}

async function jobCommand(parsed: ParsedArgs, processes: HonuaOgcProcesses): Promise<void> {
  const [action, jobId] = parsed.positionals;
  if (!jobId) throw new ArgError(GP_USAGE);
  const run = processes.job(jobId);
  switch (action) {
    case "status":
      await run.poll();
      report(parsed, snapshotDocument("status", run));
      return;
    case "results":
      report(parsed, await awaitJobDocument("results", run, deadlineOf(parsed)));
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
  const inputs: Record<string, unknown> = { ...inputsDocument(getString(parsed, "inputs")) };
  for (const pair of getArray(parsed, "input")) {
    const separator = pair.indexOf("=");
    if (separator <= 0) throw new ArgError(`--input expects <name>=<value>, got "${pair}".`);
    inputs[pair.slice(0, separator)] = jsonOrText(pair.slice(separator + 1));
  }
  return inputs as OgcProcessInputs;
}

function inputsDocument(raw: string | undefined): Record<string, unknown> {
  if (raw === undefined) return {};
  const text = raw.startsWith("@") ? readFileSync(raw.slice(1), "utf8") : raw;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ArgError("--inputs must be a JSON object or @file containing one.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ArgError("--inputs must be a JSON object keyed by process input id.");
  }
  return value as Record<string, unknown>;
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

async function awaitJobDocument(verb: GpVerb, run: IJobRun, deadlineMs: number): Promise<GpJobDocument> {
  const interrupt = new AbortController();
  const onInterrupt = () => interrupt.abort();
  process.once("SIGINT", onInterrupt);
  try {
    const { outputs } = await run.results({ deadlineMs, signal: interrupt.signal });
    return { ...snapshotDocument(verb, run), outcome: "successful", outputs };
  } catch (error) {
    return failureDocument(verb, run, error);
  } finally {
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
  if (verb === "cancel") return isJobTerminal(outcome) ? 0 : GP_EXIT_CODES.failed;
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
      return `Job ${job} ended ${document.status}.`;
  }
}
