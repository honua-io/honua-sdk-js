import { HonuaHttpError } from "../core/errors.js";
import {
  HonuaSceneAccessSessionError,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
  isPathWithinPrefix,
} from "../scene-workspace/scene-access-session.js";
import type { HonuaSceneResolution } from "../scene-workspace/scene-discovery.js";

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

interface PublicAssetScope {
  readonly origin: string;
  readonly pathPrefix: string;
}

interface OpenedSceneState {
  readonly resolution: HonuaSceneResolution;
  readonly session: SceneProtectedAssetSession | undefined;
  readonly fetchFn: typeof fetch;
  readonly primaryBaseUrl: string | undefined;
  readonly publicScopes: readonly PublicAssetScope[];
  readonly lifecycleController: AbortController;
  status: "open" | "closed";
}

const HTTP_MOVED_PERMANENTLY = 301;
const HTTP_FOUND = 302;
const HTTP_SEE_OTHER = 303;
const HTTP_TEMPORARY_REDIRECT = 307;
const HTTP_PERMANENT_REDIRECT = 308;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const SCOPE_VIOLATION_CODE = "scope-violation" as const;

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  HTTP_MOVED_PERMANENTLY,
  HTTP_FOUND,
  HTTP_SEE_OTHER,
  HTTP_TEMPORARY_REDIRECT,
  HTTP_PERMANENT_REDIRECT,
]);

export function buildOpenedScene(
  resolution: HonuaSceneResolution,
  session: SceneProtectedAssetSession | undefined,
  configuredFetch?: typeof fetch,
): HonuaOpenedScene {
  const state = createOpenedSceneState(resolution, session, configuredFetch);
  const close = (): void => closeOpenedScene(state);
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
    fetchAsset: (request, signal) => fetchOpenedSceneAsset(state, request, signal),
    fetchJson: <T = unknown>(request: string | SceneAssetResourceRequest, signal?: AbortSignal) =>
      fetchOpenedSceneJson<T>(state, request, signal),
    close,
    [Symbol.dispose]: close,
    toJSON: () => serializeOpenedScene(state),
    toString: () => formatOpenedScene(state),
  };
}

function createOpenedSceneState(
  resolution: HonuaSceneResolution,
  session: SceneProtectedAssetSession | undefined,
  configuredFetch?: typeof fetch,
): OpenedSceneState {
  return {
    resolution,
    session,
    fetchFn: configuredFetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init)),
    primaryBaseUrl:
      resolution.tilesetUrl ?? resolution.copcUrl ?? resolution.terrainUrl ?? resolution.endpoints[0]?.url,
    publicScopes: collectPublicAssetScopes(resolution),
    lifecycleController: new AbortController(),
    status: "open",
  };
}

function closeOpenedScene(state: OpenedSceneState): void {
  if (state.status === "closed") return;
  state.status = "closed";
  state.lifecycleController.abort();
  state.session?.dispose();
}

async function fetchOpenedSceneJson<T = unknown>(
  state: OpenedSceneState,
  request: string | SceneAssetResourceRequest,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetchOpenedSceneAsset(state, request, signal);
  assertOkJsonResponse(state.resolution.sceneId, response);
  return (await response.json()) as T;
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
  assertPublicAssetInScope(normalized.url, state.publicScopes);
  const requestSignal = mergeSignals(state.lifecycleController.signal, normalized.signal);
  const response = await state.fetchFn(normalized.url, {
    method: normalized.method ?? "GET",
    headers: normalized.headers,
    redirect: "error",
    signal: requestSignal,
  });
  if (response.type === "opaqueredirect" || REDIRECT_STATUSES.has(response.status)) {
    throw new HonuaSceneAccessSessionError(
      "redirect-denied",
      `Redirect refused while fetching public scene "${state.resolution.sceneId}" asset.`,
      { statusCode: response.status },
    );
  }
  return response;
}

function collectPublicAssetScopes(resolution: HonuaSceneResolution): PublicAssetScope[] {
  const urls = [
    ...resolution.endpoints.map((endpoint) => endpoint.url),
    resolution.tilesetUrl,
    resolution.copcUrl,
    resolution.terrainUrl,
  ];
  const scopes: PublicAssetScope[] = [];
  for (const raw of urls) {
    const scope = toPublicAssetScope(raw);
    if (!scope) continue;
    const exists = scopes.some((entry) => entry.origin === scope.origin && entry.pathPrefix === scope.pathPrefix);
    if (!exists) scopes.push(scope);
  }
  return scopes;
}

function toPublicAssetScope(raw: string | undefined): PublicAssetScope | undefined {
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    return undefined;
  }
  const pathPrefix = parsed.pathname.slice(0, parsed.pathname.lastIndexOf("/") + 1) || "/";
  return { origin: parsed.origin, pathPrefix };
}

function assertPublicAssetInScope(url: string, scopes: readonly PublicAssetScope[]): void {
  const parsed = new URL(url);
  const matched = scopes.some(
    (scope) => parsed.origin === scope.origin && isPathWithinPrefix(parsed.pathname, scope.pathPrefix),
  );
  if (!matched) {
    throw new HonuaSceneAccessSessionError(
      SCOPE_VIOLATION_CODE,
      `Scene asset URL "${parsed.origin}${parsed.pathname}" is outside the resolved scene endpoints.`,
    );
  }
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

function formatOpenedScene(state: OpenedSceneState): string {
  const { resolution, session, status } = state;
  return `HonuaOpenedScene { sceneId=${resolution.sceneId}, closed=${String(status === "closed")}, protected=${String(session !== undefined)} }`;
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
    throw new HonuaSceneAccessSessionError(SCOPE_VIOLATION_CODE, "Scene asset URL must be a non-empty string.");
  }
  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    throw new HonuaSceneAccessSessionError(SCOPE_VIOLATION_CODE, `Invalid scene asset URL "${rawUrl}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HonuaSceneAccessSessionError(
      SCOPE_VIOLATION_CODE,
      `Unsupported scene asset URL protocol "${parsed.protocol}".`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new HonuaSceneAccessSessionError(
      SCOPE_VIOLATION_CODE,
      "Scene asset URL must not include embedded credentials.",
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
  if (response.status === HTTP_UNAUTHORIZED) {
    throw new HonuaSceneAccessSessionError("unauthorized", `Scene "${sceneId}" asset request returned HTTP 401.`, {
      statusCode: HTTP_UNAUTHORIZED,
    });
  }
  if (response.status === HTTP_FORBIDDEN) {
    throw new HonuaSceneAccessSessionError("forbidden", `Scene "${sceneId}" asset request returned HTTP 403.`, {
      statusCode: HTTP_FORBIDDEN,
    });
  }
  throw new HonuaHttpError(response.status, `Scene "${sceneId}" asset request failed.`, undefined);
}
