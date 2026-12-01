/**
 * Host-bound protected-scene asset session with access-envelope acquisition,
 * strict origin/path credential scoping, single-flight refresh, and a
 * credential-safe Cesium resource factory.
 *
 * @module
 */

import { cancelBody } from "../core/http-range.js";
import {
  appendDescriptorQuery,
  hasUrlEmbeddedCredentials,
  isPathWithinPrefix,
  isUnambiguousAssetPath,
} from "./access-security.js";
import {
  MAX_REDIRECT_HOPS,
  REDIRECT_STATUSES,
  assertRequestInScope,
  awaitWithSignal,
  buildAuthorizedDescriptor,
  classifyAcquisitionError,
  parseEnvelopePayload,
  parseHttpUrl,
  parseInitialScope,
  requireNonEmpty,
  resolveCurrentStatus,
  resolveRedirectTarget,
  validateAffordancePath,
} from "./access-session-scope.js";
import {
  type ActiveEnvelope,
  type CesiumResourceDescriptor,
  type CreateProtectedSceneAssetSessionOptions,
  HonuaSceneAccessSessionError,
  type SceneAccessScope,
  type SceneAccessSessionSnapshot,
  type SceneAccessSessionStatus,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
  TransientSceneRefreshError,
} from "./access-session-types.js";

export { hasUrlEmbeddedCredentials, isPathWithinPrefix, isUnambiguousAssetPath };
export {
  HonuaSceneAccessSessionError,
  type CesiumResourceDescriptor,
  type CreateProtectedSceneAssetSessionOptions,
  type SceneAccessAffordance,
  type SceneAccessCredentialTransport,
  type SceneAccessEnvelopePayload,
  type SceneAccessScope,
  type SceneAccessSessionErrorCode,
  type SceneAccessSessionSnapshot,
  type SceneAccessSessionStatus,
  type SceneAssetResourceRequest,
  type SceneProtectedAssetSession,
} from "./access-session-types.js";

class ProtectedSceneAssetSessionImpl {
  public readonly sceneId: string;
  private readonly options: CreateProtectedSceneAssetSessionOptions;
  private readonly initialScope: SceneAccessScope;
  private readonly affordancePath: string;
  private readonly now: () => number;
  private readonly fetchFn: typeof fetch;
  private active: ActiveEnvelope | undefined;
  private currentScope: SceneAccessScope;
  private status: SceneAccessSessionStatus = "idle";
  private refreshCount = 0;
  private generation = 0;
  private inFlightRefresh: Promise<ActiveEnvelope> | undefined;
  private lifecycleController = new AbortController();

  public constructor(options: CreateProtectedSceneAssetSessionOptions) {
    this.options = options;
    this.sceneId = requireNonEmpty(options.sceneId, "invalid-affordance", "sceneId must be a non-empty string.");
    this.initialScope = parseInitialScope(options.affordance);
    this.currentScope = this.initialScope;
    this.affordancePath = validateAffordancePath(options.affordance);
    this.now = options.now ?? (() => Date.now());
    this.fetchFn = options.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  }

  public snapshot(): SceneAccessSessionSnapshot {
    const computedStatus = resolveCurrentStatus(this.status, this.active, this.now());
    return Object.freeze({
      sceneId: this.sceneId,
      status: computedStatus,
      origin: this.currentScope.origin,
      pathPrefix: this.currentScope.pathPrefix,
      transport: this.currentScope.transport,
      allowedMethods: Object.freeze([...this.currentScope.allowedMethods]),
      ...(this.active ? { expiresAt: this.active.expiresAtIso, refreshAfter: this.active.refreshAfterIso } : {}),
      refreshCount: this.refreshCount,
      generation: this.generation,
    });
  }

  public isUrlInScope(url: string): boolean {
    if (this.status === "disposed") return false;
    try {
      const parsed = parseHttpUrl(url, "scope-violation");
      return (
        parsed.origin === this.currentScope.origin && isPathWithinPrefix(parsed.pathname, this.currentScope.pathPrefix)
      );
    } catch {
      return false;
    }
  }

  public async ensureAccess(
    ensureOptions: { readonly forceRefresh?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<SceneAccessSessionSnapshot> {
    await this.ensureLiveEnvelope(ensureOptions);
    return this.snapshot();
  }

  public async authorizeRequest(request: SceneAssetResourceRequest): Promise<CesiumResourceDescriptor> {
    const envelope = await this.ensureLiveEnvelope({ signal: request.signal });
    const method = (request.method ?? "GET").toUpperCase();
    const parsedUrl = assertRequestInScope(request.url, method, envelope.scope);
    return buildAuthorizedDescriptor(parsedUrl, envelope, request.headers);
  }

  public async fetchAsset(request: SceneAssetResourceRequest): Promise<Response> {
    const envelope = await this.ensureLiveEnvelope({ signal: request.signal });
    const first = await this.executeSingleFetch(request, envelope);
    if (first.status === 403) return this.throwStatusError(first, "forbidden", 403);
    if (first.status !== 401) return first;
    await cancelBody(first);
    const rotated = await this.ensureLiveEnvelope({
      forceRefresh: this.active === envelope,
      signal: request.signal,
    });
    const retry = await this.executeSingleFetch(request, rotated);
    if (retry.status === 401) return this.throwStatusError(retry, "unauthorized", 401);
    if (retry.status === 403) return this.throwStatusError(retry, "forbidden", 403);
    return retry;
  }

  public createCesiumResourceFactory(factoryOptions: { readonly baseUrl?: string } = {}) {
    const base = factoryOptions.baseUrl ?? `${this.currentScope.origin}${this.currentScope.pathPrefix}`;
    return async (resourceUrl: string, signal?: AbortSignal): Promise<CesiumResourceDescriptor> => {
      const resolved = new URL(resourceUrl, base).toString();
      return this.authorizeRequest({ url: resolved, method: "GET", signal });
    };
  }

  public dispose(): void {
    if (this.status === "disposed") return;
    this.status = "disposed";
    this.active = undefined;
    this.inFlightRefresh = undefined;
    this.lifecycleController.abort();
    this.lifecycleController = new AbortController();
    this.notifySnapshot();
  }

  public toString(): string {
    const snap = this.snapshot();
    return `SceneProtectedAssetSession { sceneId=${snap.sceneId}, status=${snap.status}, origin=${snap.origin}, pathPrefix=${snap.pathPrefix}, token=[redacted] }`;
  }

  private notifySnapshot(): void {
    this.options.onSnapshot?.(this.snapshot());
  }

  private ensureNotDisposed(): void {
    if (this.status === "disposed") {
      throw new HonuaSceneAccessSessionError(
        "disposed",
        `Protected scene session for "${this.sceneId}" has been disposed.`,
      );
    }
  }

  private async throwStatusError(
    response: Response,
    code: "forbidden" | "unauthorized",
    statusCode: number,
  ): Promise<never> {
    await cancelBody(response);
    const message =
      code === "forbidden"
        ? `Access forbidden for protected scene "${this.sceneId}".`
        : `Protected scene "${this.sceneId}" rejected credentials after envelope refresh.`;
    throw new HonuaSceneAccessSessionError(code, message, { statusCode });
  }

  private acquireEnvelope(signal?: AbortSignal): Promise<ActiveEnvelope> {
    if (this.inFlightRefresh) return awaitWithSignal(this.inFlightRefresh, signal);
    this.status = "refreshing";
    const task = Promise.resolve().then(() => this.runEnvelopeAcquisition());
    this.inFlightRefresh = task;
    this.notifySnapshot();
    return awaitWithSignal(task, signal);
  }

  private async runEnvelopeAcquisition(): Promise<ActiveEnvelope> {
    try {
      this.ensureNotDisposed();
      const raw = await this.options.execute<unknown>(
        "POST",
        this.affordancePath,
        undefined,
        this.lifecycleController.signal,
      );
      this.ensureNotDisposed();
      const parsed = parseEnvelopePayload(raw, {
        expectedSceneId: this.sceneId,
        baseScope: this.initialScope,
        timestamp: this.now(),
        expectedTransport: this.options.affordance.transport,
      });
      this.active = parsed;
      this.currentScope = parsed.scope;
      this.refreshCount += 1;
      this.generation += 1;
      this.status = "active";
      this.notifySnapshot();
      return parsed;
    } catch (cause) {
      const error = classifyAcquisitionError(cause, this.active?.token);
      if (this.status === "disposed") throw error;
      if (error.reason === "unauthorized" || error.reason === "forbidden") this.active = undefined;
      this.status = this.active && this.now() < this.active.expiresAtMs ? "active" : "expired";
      this.notifySnapshot();
      throw error;
    } finally {
      this.inFlightRefresh = undefined;
    }
  }

  private async ensureLiveEnvelope(
    requestOptions: { readonly forceRefresh?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<ActiveEnvelope> {
    this.ensureNotDisposed();
    requestOptions.signal?.throwIfAborted();
    const ts = this.now();
    const needsRefresh =
      requestOptions.forceRefresh === true ||
      !this.active ||
      ts >= this.active.refreshAfterMs ||
      ts >= this.active.expiresAtMs;
    if (!needsRefresh && this.active) return this.active;
    try {
      return await this.acquireEnvelope(requestOptions.signal);
    } catch (cause) {
      requestOptions.signal?.throwIfAborted();
      this.ensureNotDisposed();
      if (
        !requestOptions.forceRefresh &&
        cause instanceof TransientSceneRefreshError &&
        this.active &&
        this.now() < this.active.expiresAtMs
      ) {
        return this.active;
      }
      throw cause;
    }
  }

  private async executeSingleFetch(request: SceneAssetResourceRequest, envelope: ActiveEnvelope): Promise<Response> {
    const method = (request.method ?? "GET").toUpperCase();
    const sessionSignal = this.lifecycleController.signal;
    const signal = request.signal ? AbortSignal.any([sessionSignal, request.signal]) : sessionSignal;
    let targetUrl = assertRequestInScope(request.url, method, envelope.scope);
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const descriptor = buildAuthorizedDescriptor(targetUrl, envelope, request.headers);
      const response = await this.fetchFn(appendDescriptorQuery(descriptor), {
        method,
        headers: descriptor.headers,
        redirect: "manual",
        signal,
      });
      if (response.type === "opaqueredirect") {
        await cancelBody(response);
        throw new HonuaSceneAccessSessionError(
          "redirect-denied",
          "Redirect target is unavailable to the scene session.",
        );
      }
      if (!REDIRECT_STATUSES.has(response.status)) return response;
      const location = response.headers.get("location");
      await cancelBody(response);
      targetUrl = resolveRedirectTarget(location, targetUrl, {
        scope: envelope.scope,
        method,
        hop,
        status: response.status,
      });
    }
    throw new HonuaSceneAccessSessionError("redirect-denied", "Maximum redirect depth exceeded.");
  }
}

/** Create a host-bound protected-scene asset session. */
export function createProtectedSceneAssetSession(
  options: CreateProtectedSceneAssetSessionOptions,
): SceneProtectedAssetSession {
  const impl = new ProtectedSceneAssetSessionImpl(options);
  return Object.freeze({
    sceneId: impl.sceneId,
    snapshot: () => impl.snapshot(),
    isUrlInScope: (url: string) => impl.isUrlInScope(url),
    ensureAccess: (opts?: { readonly forceRefresh?: boolean; readonly signal?: AbortSignal }) =>
      impl.ensureAccess(opts),
    authorizeRequest: (req: SceneAssetResourceRequest) => impl.authorizeRequest(req),
    fetchAsset: (req: SceneAssetResourceRequest) => impl.fetchAsset(req),
    createCesiumResourceFactory: (opts?: { readonly baseUrl?: string }) => impl.createCesiumResourceFactory(opts),
    dispose: () => impl.dispose(),
    toJSON: () => impl.snapshot(),
    toString: () => impl.toString(),
  });
}
