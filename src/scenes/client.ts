import type { HonuaClient } from "../core/client.js";
import {
  type CreateProtectedSceneAssetSessionOptions,
  HonuaSceneAccessSessionError,
  type SceneAccessSessionSnapshot,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
  createProtectedSceneAssetSession as createProtectedSceneAssetSessionInternal,
} from "../scene-workspace/scene-access-session.js";
import {
  type HonuaScene,
  type HonuaSceneResolution,
  type SceneDiscoveryRequestExecutor,
  getScene as getSceneInternal,
  listScenes as listScenesInternal,
  resolveScene as resolveSceneInternal,
} from "../scene-workspace/scene-discovery.js";

/** Structural subset of `HonuaClient` used by `@honua/sdk-js/scenes`. */
export type SceneHonuaClient = Pick<HonuaClient, "pipelineRequestJson">;

/** Client input accepted by scene discovery and session helpers: `HonuaClient` or an executor function. */
export type SceneClientInput = SceneHonuaClient | SceneDiscoveryRequestExecutor;

/** Options for {@link HonuaSceneClient} and {@link createSceneClient}. */
export interface HonuaSceneClientOptions {
  /** Fetch implementation for scene asset requests (defaults to `globalThis.fetch`). */
  readonly fetchFn?: typeof fetch;
  /** Deterministic clock returning epoch milliseconds (defaults to `Date.now`). */
  readonly now?: () => number;
  /** Optional hook notified on credential-free protected session transitions. */
  readonly onSnapshot?: (snapshot: SceneAccessSessionSnapshot) => void;
}

/** Options for {@link HonuaSceneClient.openScene} and {@link openScene}. */
export interface OpenSceneOptions extends HonuaSceneClientOptions {
  /** Caller cancellation signal for scene resolution and initial access acquisition. */
  readonly signal?: AbortSignal;
}

/** Options for {@link createProtectedSceneAssetSession}, accepting either a `HonuaClient` or executor. */
export type CreateSceneAssetSessionOptions = Omit<CreateProtectedSceneAssetSessionOptions, "execute"> &
  (
    | { readonly client: SceneHonuaClient; readonly execute?: never }
    | { readonly execute: SceneDiscoveryRequestExecutor; readonly client?: never }
  );

/** An opened Honua 3D scene handle with automatic protected-asset session management. */
export interface HonuaOpenedScene {
  readonly sceneId: string;
  readonly resolution: HonuaSceneResolution;
  /** Active protected session when the scene requires authentication; `undefined` for public scenes. */
  readonly session: SceneProtectedAssetSession | undefined;
  readonly tilesetUrl: string | undefined;
  readonly copcUrl: string | undefined;
  readonly terrainUrl: string | undefined;
  readonly isClosed: boolean;
  fetchAsset(request: string | SceneAssetResourceRequest, signal?: AbortSignal): Promise<Response>;
  fetchJson<T = unknown>(request: string | SceneAssetResourceRequest, signal?: AbortSignal): Promise<T>;
  close(): void;
  [Symbol.dispose](): void;
  toJSON(): Record<string, unknown>;
  toString(): string;
}

/** Adapt a `HonuaClient` (or an existing executor) into a {@link SceneDiscoveryRequestExecutor}. */
export function toSceneRequestExecutor(clientOrExecutor: SceneClientInput): SceneDiscoveryRequestExecutor {
  if (typeof clientOrExecutor === "function") {
    return clientOrExecutor;
  }
  return <T = unknown>(...args: Parameters<SceneDiscoveryRequestExecutor>): Promise<T> =>
    clientOrExecutor.pipelineRequestJson<T>(...args);
}

/**
 * Lean, zero-UI client for Honua 3D scene discovery, endpoint resolution, and
 * protected-scene asset sessions.
 */
export class HonuaSceneClient {
  private readonly execute: SceneDiscoveryRequestExecutor;
  private readonly defaults: HonuaSceneClientOptions;

  public constructor(client: SceneClientInput, options: HonuaSceneClientOptions = {}) {
    this.execute = toSceneRequestExecutor(client);
    this.defaults = options;
  }

  /** List available 3D scenes from `GET /api/scenes`. */
  public listScenes(signal?: AbortSignal): Promise<HonuaScene[]> {
    return listScenesInternal(this.execute, signal);
  }

  /** Fetch one scene's metadata from `GET /api/scenes/{sceneId}`. */
  public getScene(sceneId: string, signal?: AbortSignal): Promise<HonuaScene> {
    return getSceneInternal(this.execute, sceneId, signal);
  }

  /** Resolve a scene's runtime endpoints from `GET /api/scenes/{sceneId}/resolve`. */
  public resolveScene(sceneId: string, signal?: AbortSignal): Promise<HonuaSceneResolution> {
    return resolveSceneInternal(this.execute, sceneId, signal);
  }

  /**
   * Resolve a scene and return an opened handle. Automatically acquires and
   * activates a scoped {@link SceneProtectedAssetSession} when the scene
   * requires authentication or advertises an access affordance.
   */
  public async openScene(sceneId: string, options: OpenSceneOptions = {}): Promise<HonuaOpenedScene> {
    const merged = mergeClientOptions(this.defaults, options);
    const resolution = await this.resolveScene(sceneId, options.signal);
    const session = await acquireOptionalSession(resolution, this.execute, merged);
    return buildOpenedScene(resolution, session, merged.fetchFn);
  }

  /** Create a host-bound protected-scene asset session directly from a resolved affordance. */
  public createProtectedAssetSession(
    options: Omit<CreateProtectedSceneAssetSessionOptions, "execute">,
  ): SceneProtectedAssetSession {
    return createProtectedSceneAssetSessionInternal({
      ...this.defaults,
      ...options,
      execute: this.execute,
    });
  }
}

/** Create a lean, zero-UI {@link HonuaSceneClient} wrapping a `HonuaClient`. */
export function createSceneClient(client: SceneClientInput, options: HonuaSceneClientOptions = {}): HonuaSceneClient {
  return new HonuaSceneClient(client, options);
}

/** List available 3D scenes using a `HonuaClient` or request executor. */
export function listScenes(client: SceneClientInput, signal?: AbortSignal): Promise<HonuaScene[]> {
  return listScenesInternal(toSceneRequestExecutor(client), signal);
}

/** Fetch one scene's metadata using a `HonuaClient` or request executor. */
export function getScene(client: SceneClientInput, sceneId: string, signal?: AbortSignal): Promise<HonuaScene> {
  return getSceneInternal(toSceneRequestExecutor(client), sceneId, signal);
}

/** Resolve one scene's runtime endpoints using a `HonuaClient` or request executor. */
export function resolveScene(
  client: SceneClientInput,
  sceneId: string,
  signal?: AbortSignal,
): Promise<HonuaSceneResolution> {
  return resolveSceneInternal(toSceneRequestExecutor(client), sceneId, signal);
}

/** Resolve and open a scene (auto-acquiring protected access when required) using a `HonuaClient`. */
export function openScene(
  client: SceneClientInput,
  sceneId: string,
  options: OpenSceneOptions = {},
): Promise<HonuaOpenedScene> {
  return new HonuaSceneClient(client, options).openScene(sceneId, options);
}

/** Create a host-bound protected-scene asset session accepting either `client` or `execute`. */
export function createProtectedSceneAssetSession(options: CreateSceneAssetSessionOptions): SceneProtectedAssetSession {
  const { client, execute, ...rest } = options;
  const resolvedExecutor = execute ?? toSceneRequestExecutor(client);
  return createProtectedSceneAssetSessionInternal({
    ...rest,
    execute: resolvedExecutor,
  });
}

function mergeClientOptions(base: HonuaSceneClientOptions, override: OpenSceneOptions): OpenSceneOptions {
  return {
    fetchFn: override.fetchFn ?? base.fetchFn,
    now: override.now ?? base.now,
    onSnapshot: override.onSnapshot ?? base.onSnapshot,
    signal: override.signal,
  };
}

async function acquireOptionalSession(
  resolution: HonuaSceneResolution,
  execute: SceneDiscoveryRequestExecutor,
  options: OpenSceneOptions,
): Promise<SceneProtectedAssetSession | undefined> {
  const requiresProtectedAccess = resolution.auth.requiresAuthentication || resolution.accessAffordance !== undefined;
  if (!requiresProtectedAccess) {
    return undefined;
  }
  if (!resolution.accessAffordance) {
    throw new HonuaSceneAccessSessionError(
      "invalid-affordance",
      `Protected scene "${resolution.sceneId}" requires authentication but advertised no access affordance.`,
    );
  }
  const session = createProtectedSceneAssetSessionInternal({
    sceneId: resolution.sceneId,
    affordance: resolution.accessAffordance,
    execute,
    fetchFn: options.fetchFn,
    now: options.now,
    onSnapshot: options.onSnapshot,
  });
  try {
    await session.ensureAccess({ signal: options.signal });
    return session;
  } catch (error) {
    session.dispose();
    throw error;
  }
}

interface OpenedSceneState {
  readonly resolution: HonuaSceneResolution;
  readonly session: SceneProtectedAssetSession | undefined;
  readonly fetchFn: typeof fetch;
  readonly primaryBaseUrl: string | undefined;
  status: "open" | "closed";
}

function buildOpenedScene(
  resolution: HonuaSceneResolution,
  session: SceneProtectedAssetSession | undefined,
  configuredFetch?: typeof fetch,
): HonuaOpenedScene {
  const state: OpenedSceneState = {
    resolution,
    session,
    fetchFn: configuredFetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init)),
    primaryBaseUrl:
      resolution.tilesetUrl ?? resolution.copcUrl ?? resolution.terrainUrl ?? resolution.endpoints[0]?.url,
    status: "open",
  };
  const fetchAsset = (request: string | SceneAssetResourceRequest, signal?: AbortSignal): Promise<Response> =>
    fetchOpenedSceneAsset(state, request, signal);
  const fetchJson = async <T = unknown>(
    request: string | SceneAssetResourceRequest,
    signal?: AbortSignal,
  ): Promise<T> => {
    const response = await fetchAsset(request, signal);
    assertOkJsonResponse(resolution.sceneId, response);
    return (await response.json()) as T;
  };
  const close = (): void => {
    if (state.status === "closed") return;
    state.status = "closed";
    session?.dispose();
  };
  return {
    sceneId: resolution.sceneId,
    resolution,
    session,
    tilesetUrl: resolution.tilesetUrl,
    copcUrl: resolution.copcUrl,
    terrainUrl: resolution.terrainUrl,
    get isClosed(): boolean {
      return state.status === "closed";
    },
    fetchAsset,
    fetchJson,
    close,
    [Symbol.dispose]: close,
    toJSON: () => serializeOpenedScene(state),
    toString: () =>
      `HonuaOpenedScene { sceneId=${resolution.sceneId}, closed=${String(state.status === "closed")}, protected=${String(session !== undefined)} }`,
  };
}

async function fetchOpenedSceneAsset(
  state: OpenedSceneState,
  request: string | SceneAssetResourceRequest,
  signal?: AbortSignal,
): Promise<Response> {
  if (state.status === "closed") {
    throw new HonuaSceneAccessSessionError("disposed", `Opened scene "${state.resolution.sceneId}" has been closed.`);
  }
  const normalized = normalizeAssetRequest(request, state.primaryBaseUrl, signal);
  if (state.session) return state.session.fetchAsset(normalized);
  return state.fetchFn(normalized.url, {
    method: normalized.method ?? "GET",
    headers: normalized.headers,
    signal: normalized.signal,
  });
}

function serializeOpenedScene(state: OpenedSceneState): Record<string, unknown> {
  const { resolution, session } = state;
  return {
    sceneId: resolution.sceneId,
    closed: state.status === "closed",
    protected: session !== undefined,
    ...(session ? { session: session.snapshot() } : {}),
    ...(resolution.tilesetUrl !== undefined ? { tilesetUrl: resolution.tilesetUrl } : {}),
    ...(resolution.copcUrl !== undefined ? { copcUrl: resolution.copcUrl } : {}),
    ...(resolution.terrainUrl !== undefined ? { terrainUrl: resolution.terrainUrl } : {}),
  };
}

function normalizeAssetRequest(
  request: string | SceneAssetResourceRequest,
  baseUrl: string | undefined,
  signal?: AbortSignal,
): SceneAssetResourceRequest {
  const raw: SceneAssetResourceRequest = typeof request === "string" ? { url: request, signal } : request;
  const resolvedUrl = resolveAssetUrl(raw.url, baseUrl);
  const mergedSignal = mergeSignals(raw.signal, signal);
  return {
    url: resolvedUrl,
    ...(raw.method !== undefined ? { method: raw.method } : {}),
    ...(raw.headers !== undefined ? { headers: raw.headers } : {}),
    ...(mergedSignal !== undefined ? { signal: mergedSignal } : {}),
  };
}

function resolveAssetUrl(rawUrl: string, baseUrl: string | undefined): string {
  const trimmed = rawUrl.trim();
  if (trimmed === "") {
    throw new HonuaSceneAccessSessionError("scope-violation", "Scene asset URL must be a non-empty string.");
  }
  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    throw new HonuaSceneAccessSessionError("scope-violation", `Invalid scene asset URL "${rawUrl}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HonuaSceneAccessSessionError(
      "scope-violation",
      `Unsupported scene asset URL protocol "${parsed.protocol}".`,
    );
  }
  return parsed.toString();
}

function mergeSignals(first?: AbortSignal, second?: AbortSignal): AbortSignal | undefined {
  if (!first) return second;
  if (!second || first === second) return first;
  return AbortSignal.any([first, second]);
}

function assertOkJsonResponse(sceneId: string, response: Response): void {
  if (response.ok) return;
  if (response.status === 401) {
    throw new HonuaSceneAccessSessionError("unauthorized", `Scene "${sceneId}" asset request returned HTTP 401.`, {
      statusCode: 401,
    });
  }
  if (response.status === 403) {
    throw new HonuaSceneAccessSessionError("forbidden", `Scene "${sceneId}" asset request returned HTTP 403.`, {
      statusCode: 403,
    });
  }
  throw new Error(`Scene "${sceneId}" asset request failed with HTTP ${response.status}.`);
}
