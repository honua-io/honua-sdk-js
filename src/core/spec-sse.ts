import type { HonuaHttpError } from "./errors.js";
import {
  HonuaSpecError,
  type SpecApplyEvent,
  type SpecApplyEventKind,
  type SpecApplyNodeStatus,
  type SpecApplyRunState,
  type SpecApplyStatus,
  type SpecApplySummary,
  type SpecDocumentRequest,
  type SpecProblem,
  type SpecWarning,
} from "./spec-types.js";
import { type SseFrame, SseFrameParser, readSseFrames } from "./sse-parser.js";

/** Mutable internal tracker for a single `POST /v1/spec/apply` SSE run. */
export class SpecApplyRunTracker {
  #applyToken: string;
  #state: SpecApplyRunState = "running";
  #lastSequence = 0;
  readonly #nodes: Record<string, SpecApplyNodeStatus> = Object.create(null) as Record<string, SpecApplyNodeStatus>;
  readonly #diagnostics: SpecWarning[] = [];
  #summary: SpecApplySummary | undefined;
  #updatedAt: string = new Date().toISOString();
  readonly #onTokenDiscovered: (token: string, tracker: SpecApplyRunTracker) => void;

  public constructor(
    initialToken: string | undefined,
    onTokenDiscovered: (token: string, tracker: SpecApplyRunTracker) => void,
  ) {
    this.#applyToken = initialToken ?? "";
    this.#onTokenDiscovered = onTokenDiscovered;
    if (initialToken) {
      this.#onTokenDiscovered(initialToken, this);
    }
  }

  public get applyToken(): string | undefined {
    return this.#applyToken || undefined;
  }

  public markCancelled(): void {
    this.#state = "cancelled";
    this.#updatedAt = new Date().toISOString();
  }

  public recordEvent(event: SpecApplyEvent): void {
    if (event.applyToken && !this.#applyToken) {
      this.#applyToken = event.applyToken;
      this.#onTokenDiscovered(event.applyToken, this);
    }
    if (typeof event.sequence === "number" && event.sequence > this.#lastSequence) {
      this.#lastSequence = event.sequence;
    }
    this.#updatedAt = event.timestamp || new Date().toISOString();
    if (event.diagnostic) this.#diagnostics.push(event.diagnostic);
    if (event.summary) this.#summary = event.summary;
    this.#recordNodeProgress(event);
    this.#recordLifecycleTransition(event);
  }

  public snapshot(): SpecApplyStatus {
    const nodesCopy: Record<string, SpecApplyNodeStatus> = {};
    for (const [key, value] of Object.entries(this.#nodes)) {
      nodesCopy[key] = Object.freeze({ ...value });
    }
    return Object.freeze({
      applyToken: this.#applyToken,
      state: this.#state,
      lastSequence: this.#lastSequence,
      nodes: Object.freeze(nodesCopy),
      diagnostics: Object.freeze([...this.#diagnostics]),
      ...(this.#summary ? { summary: Object.freeze({ ...this.#summary }) } : {}),
      updatedAt: this.#updatedAt,
    });
  }

  #recordNodeProgress(event: SpecApplyEvent): void {
    if (!event.nodeId) return;
    const nodeState = mapNodeEventState(event.kind);
    if (!nodeState) return;
    this.#nodes[event.nodeId] = {
      nodeId: event.nodeId,
      state: nodeState,
      ...(event.contentHash ? { contentHash: event.contentHash } : {}),
      ...(event.diagnostic ? { diagnostic: event.diagnostic } : {}),
      ...(event.actualCost ? { actualCost: event.actualCost } : {}),
      updatedAt: this.#updatedAt,
    };
  }

  #recordLifecycleTransition(event: SpecApplyEvent): void {
    if (event.kind === "ApplyStarted") {
      this.#state = "running";
    } else if (event.kind === "ApplyCancelled") {
      this.#state = "cancelled";
    } else if (event.kind === "ApplyCompleted") {
      if (event.summary?.cancelled) this.#state = "cancelled";
      else if ((event.summary?.failedNodes ?? 0) > 0) this.#state = "failed";
      else this.#state = "completed";
    }
  }
}

/** SSE frames of one apply response, plus a way to cancel the response while a read is pending. */
export interface SpecApplyFrameSource {
  readonly frames: AsyncIterable<SseFrame>;
  readonly cancel: () => void;
}

/** Lock the apply response body up front so closing the stream can cancel the active reader. */
export function openSpecApplyFrames(response: Response): SpecApplyFrameSource {
  if (!response.body) {
    return { frames: parseBufferedSseFrames(response), cancel: () => undefined };
  }
  const reader = response.body.getReader();
  return {
    frames: readSseFrames(reader),
    cancel: () => {
      void reader.cancel().catch(() => undefined);
    },
  };
}

async function* parseBufferedSseFrames(response: Response): AsyncGenerator<SseFrame> {
  yield* new SseFrameParser().push(await response.text());
}

export async function* readSpecApplyEvents(
  frames: AsyncIterable<SseFrame>,
  tracker: SpecApplyRunTracker,
  onDone: () => void,
): AsyncGenerator<SpecApplyEvent, void, undefined> {
  try {
    for await (const frame of frames) yield* recordSpecApplyFrame(frame, tracker);
  } finally {
    onDone();
  }
}

function* recordSpecApplyFrame(frame: SseFrame, tracker: SpecApplyRunTracker): Generator<SpecApplyEvent> {
  if (frame.data === "") return;
  const event = JSON.parse(frame.data) as SpecApplyEvent | null;
  if (!event || typeof event !== "object") return;
  tracker.recordEvent(event);
  yield event;
}

function mapNodeEventState(kind: SpecApplyEventKind): SpecApplyNodeStatus["state"] | undefined {
  switch (kind) {
    case "Queued":
      return "queued";
    case "Running":
      return "running";
    case "Cached":
      return "cached";
    case "Succeeded":
      return "succeeded";
    case "Failed":
      return "failed";
    case "Skipped":
      return "skipped";
    default:
      return undefined;
  }
}

export function validateSpecDocumentRequest(request: SpecDocumentRequest): void {
  if (!request || typeof request !== "object") {
    throw new HonuaSpecError(0, "Spec document request is required.");
  }
  if (typeof request.grammarVersion !== "string" || request.grammarVersion.trim().length === 0) {
    throw new HonuaSpecError(0, "Spec document request requires a non-empty grammarVersion.");
  }
  if (typeof request.processFamilyVersion !== "string" || request.processFamilyVersion.trim().length === 0) {
    throw new HonuaSpecError(0, "Spec document request requires a non-empty processFamilyVersion.");
  }
  if (!Array.isArray(request.nodes)) {
    throw new HonuaSpecError(0, "Spec document request requires a nodes array.");
  }
}

export function parseSpecJsonPayload<T>(bodyText: string, label: string): T {
  try {
    const parsed = JSON.parse(bodyText) as T | null;
    if (parsed === null || parsed === undefined) {
      throw new HonuaSpecError(200, `Server returned null response for spec ${label}.`, { responseBody: bodyText });
    }
    return parsed;
  } catch (error) {
    if (error instanceof HonuaSpecError) throw error;
    throw new HonuaSpecError(200, `Failed to parse spec ${label} JSON response.`, {
      cause: error,
      responseBody: bodyText,
    });
  }
}

function parseSpecProblem(body: unknown): SpecProblem | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const candidate = body as Record<string, unknown>;
  if (typeof candidate.detail !== "string" && typeof candidate.title !== "string") return undefined;
  return {
    type: typeof candidate.type === "string" ? candidate.type : "about:blank",
    title: typeof candidate.title === "string" ? candidate.title : "Spec request failed",
    status: typeof candidate.status === "number" ? candidate.status : 0,
    detail: typeof candidate.detail === "string" ? candidate.detail : String(candidate.title ?? "Spec request failed"),
    code: typeof candidate.code === "string" ? candidate.code : "spec-error",
    ...(typeof candidate.nodeId === "string" ? { nodeId: candidate.nodeId } : {}),
    ...(typeof candidate.remedy === "string" ? { remedy: candidate.remedy } : {}),
  };
}

export function buildSpecProblemError(statusCode: number, statusText: string, bodyText: string): HonuaSpecError {
  let parsedBody: unknown;
  try {
    parsedBody = bodyText ? JSON.parse(bodyText) : undefined;
  } catch {
    parsedBody = undefined;
  }
  const problem = parseSpecProblem(parsedBody);
  const message = problem?.detail ?? problem?.title ?? (statusText || "Spec request failed.");
  return new HonuaSpecError(statusCode, message, { problem, responseBody: bodyText });
}

export function specErrorFromHttpError(error: HonuaHttpError): HonuaSpecError {
  const problem = parseSpecProblem(error.body);
  const responseBody =
    typeof error.body === "string" ? error.body : error.body ? JSON.stringify(error.body) : undefined;
  const message = problem?.detail ?? problem?.title ?? error.message;
  return new HonuaSpecError(error.statusCode, message, {
    cause: error,
    receipt: error.receipt,
    requestId: error.requestId,
    problem,
    responseBody,
  });
}
