import { HonuaHttpError } from "../core/errors.js";
import {
  HonuaSceneAccessSessionError,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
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
  status: "open" | "closed";
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export function buildOpenedScene(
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
    publicScopes: collectPublicAssetScopes(resolution),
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
  assertPublicAssetInScope(normalized.url, state.publicScopes);
  const response = await state.fetchFn(normalized.url, {
    method: normalized.method ?? "GET",
    headers: normalized.headers,
    redirect: "error",
    signal: normalized.signal,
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
  if (parsed.pathname.includes("..") || parsed.pathname.includes("\\") || /%(?:25|2e|2f|5c)/i.test(parsed.pathname)) {
    throw new HonuaSceneAccessSessionError("scope-violation", `Scene asset path "${parsed.pathname}" is ambiguous.`);
  }
  const matched = scopes.some((scope) => {
    const barePrefix = scope.pathPrefix.endsWith("/") ? scope.pathPrefix.slice(0, -1) : scope.pathPrefix;
    return (
      parsed.origin === scope.origin && (parsed.pathname === barePrefix || parsed.pathname.startsWith(scope.pathPrefix))
    );
  });
  if (!matched) {
    throw new HonuaSceneAccessSessionError(
      "scope-violation",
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
  if (parsed.username || parsed.password) {
    throw new HonuaSceneAccessSessionError("scope-violation", "Scene asset URL must not include embedded credentials.");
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
  throw new HonuaHttpError(response.status, `Scene "${sceneId}" asset request failed.`, undefined);
}
