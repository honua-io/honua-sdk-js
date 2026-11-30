import { HonuaHttpError } from "../core/errors.js";
import { cancelBody } from "../core/http-range.js";
import {
  HonuaSceneAccessSessionError,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
  hasUrlEmbeddedCredentials,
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

class OpenedSceneHandle implements HonuaOpenedScene {
  public readonly sceneId: string;
  public readonly resolution: HonuaSceneResolution;
  public readonly session: SceneProtectedAssetSession | undefined;
  public readonly tilesetUrl: string | undefined;
  public readonly copcUrl: string | undefined;
  public readonly terrainUrl: string | undefined;

  private readonly fetchFn: typeof fetch;
  private readonly primaryBaseUrl: string | undefined;
  private readonly publicScopes: readonly PublicAssetScope[];
  private readonly lifecycleController = new AbortController();
  private status: "open" | "closed" = "open";

  public constructor(
    resolution: HonuaSceneResolution,
    session: SceneProtectedAssetSession | undefined,
    configuredFetch?: typeof fetch,
  ) {
    this.sceneId = resolution.sceneId;
    this.resolution = resolution;
    this.session = session;
    this.tilesetUrl = resolution.tilesetUrl;
    this.copcUrl = resolution.copcUrl;
    this.terrainUrl = resolution.terrainUrl;
    this.fetchFn = configuredFetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
    this.primaryBaseUrl =
      resolution.tilesetUrl ?? resolution.copcUrl ?? resolution.terrainUrl ?? resolution.endpoints[0]?.url;
    this.publicScopes = collectPublicAssetScopes(resolution);
  }

  public get isClosed(): boolean {
    return this.status === "closed";
  }

  public async fetchAsset(request: string | SceneAssetResourceRequest, signal?: AbortSignal): Promise<Response> {
    if (this.status === "closed") {
      throw new HonuaSceneAccessSessionError("disposed", `Opened scene "${this.sceneId}" has been closed.`);
    }
    const normalized = normalizeAssetRequest(request, this.primaryBaseUrl, signal);
    if (this.session) return this.session.fetchAsset(normalized);
    return this.fetchPublicAsset(normalized);
  }

  public async fetchJson<T = unknown>(request: string | SceneAssetResourceRequest, signal?: AbortSignal): Promise<T> {
    const response = await this.fetchAsset(request, signal);
    await assertOkJsonResponse(this.sceneId, response);
    return (await response.json()) as T;
  }

  public close(): void {
    if (this.status === "closed") return;
    this.status = "closed";
    this.lifecycleController.abort();
    this.session?.dispose();
  }

  public [Symbol.dispose](): void {
    this.close();
  }

  public toJSON(): Record<string, unknown> {
    return {
      sceneId: this.sceneId,
      closed: this.isClosed,
      protected: this.session !== undefined,
      ...(this.session ? { session: this.session.snapshot() } : {}),
      ...(this.tilesetUrl !== undefined ? { tilesetUrl: this.tilesetUrl } : {}),
      ...(this.copcUrl !== undefined ? { copcUrl: this.copcUrl } : {}),
      ...(this.terrainUrl !== undefined ? { terrainUrl: this.terrainUrl } : {}),
    };
  }

  public toString(): string {
    return `HonuaOpenedScene { sceneId=${this.sceneId}, closed=${String(this.isClosed)}, protected=${String(this.session !== undefined)} }`;
  }

  private async fetchPublicAsset(normalized: SceneAssetResourceRequest): Promise<Response> {
    assertPublicAssetInScope(normalized.url, this.publicScopes);
    const requestSignal = mergeSignals(this.lifecycleController.signal, normalized.signal);
    const response = await this.fetchFn(normalized.url, {
      method: normalized.method ?? "GET",
      headers: normalized.headers,
      redirect: "manual",
      signal: requestSignal,
    });
    if (response.type === "opaqueredirect" || REDIRECT_STATUSES.has(response.status)) {
      await cancelBody(response);
      throw new HonuaSceneAccessSessionError(
        "redirect-denied",
        `Redirect refused while fetching public scene "${this.sceneId}" asset.`,
        { statusCode: response.status },
      );
    }
    return response;
  }
}

export function buildOpenedScene(
  resolution: HonuaSceneResolution,
  session: SceneProtectedAssetSession | undefined,
  configuredFetch?: typeof fetch,
): HonuaOpenedScene {
  return new OpenedSceneHandle(resolution, session, configuredFetch);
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
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || hasUrlEmbeddedCredentials(raw, parsed)) {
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
  if (hasUrlEmbeddedCredentials(trimmed, parsed)) {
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

async function assertOkJsonResponse(sceneId: string, response: Response): Promise<void> {
  if (response.ok) return;
  await cancelBody(response);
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
