import { HonuaSdkError } from "../core/error-envelope.js";
import type { SceneDiscoveryRequestExecutor } from "./discovery-types.js";

/** Transport used to carry the short-lived scene access token on asset requests. */
export type SceneAccessCredentialTransport = "header" | "query";

/** Lifecycle state of a protected-scene asset session. */
export type SceneAccessSessionStatus = "idle" | "active" | "refreshing" | "expired" | "disposed";

/** Failure codes raised by {@link HonuaSceneAccessSessionError}. */
export type SceneAccessSessionErrorCode =
  | "invalid-affordance"
  | "scope-violation"
  | "cross-origin-denied"
  | "redirect-denied"
  | "method-denied"
  | "expired"
  | "unauthorized"
  | "forbidden"
  | "disposed"
  | "refresh-failed";

/** Credential-free POST acquisition affordance advertised by scene resolution. */
export interface SceneAccessAffordance {
  readonly method: "POST";
  readonly path: string;
  readonly origin?: string;
  readonly pathPrefix?: string;
  readonly transport?: SceneAccessCredentialTransport;
  readonly headerName?: string;
  readonly queryParam?: string;
  readonly allowRedirects?: boolean;
}

/** Explicit credential scope bound to a single scene origin and path prefix. */
export interface SceneAccessScope {
  readonly origin: string;
  readonly pathPrefix: string;
  readonly allowedMethods: readonly string[];
  readonly transport: SceneAccessCredentialTransport;
  readonly headerName?: string;
  readonly queryParam?: string;
  readonly valueTemplate?: string;
  readonly allowRedirects: boolean;
}

/** Raw envelope shape returned by the server POST acquisition route. */
export interface SceneAccessEnvelopePayload {
  readonly sceneId: string;
  readonly token: string;
  readonly expiresAt: string;
  readonly refreshAfter: string;
  readonly contractVersion: "2026-08-v1";
  readonly allowedMethods: readonly string[];
  readonly assetScopes: readonly {
    readonly scheme: string;
    readonly host: string;
    readonly port: number;
    readonly pathPrefix: string;
  }[];
  readonly transports: readonly {
    readonly kind: SceneAccessCredentialTransport;
    readonly name: string;
    readonly valueTemplate: string;
    readonly preferred: boolean;
  }[];
}

/** Credential-free, serializable snapshot of a protected-scene asset session. */
export interface SceneAccessSessionSnapshot {
  readonly sceneId: string;
  readonly status: SceneAccessSessionStatus;
  readonly origin: string;
  readonly pathPrefix: string;
  readonly transport: SceneAccessCredentialTransport;
  readonly allowedMethods: readonly string[];
  readonly expiresAt?: string;
  readonly refreshAfter?: string;
  readonly refreshCount: number;
  readonly generation: number;
}

/** Asset request passed to {@link SceneProtectedAssetSession.authorizeRequest} or `fetchAsset`. */
export interface SceneAssetResourceRequest {
  readonly url: string;
  readonly method?: "GET" | "HEAD";
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** Runtime-only Cesium `Resource` descriptor carrying scoped credentials. */
export interface CesiumResourceDescriptor {
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly queryParameters?: Readonly<Record<string, string>>;
}

/** Options for {@link createProtectedSceneAssetSession}. */
export interface CreateProtectedSceneAssetSessionOptions {
  readonly sceneId: string;
  readonly affordance: SceneAccessAffordance;
  readonly execute: SceneDiscoveryRequestExecutor;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly onSnapshot?: (snapshot: SceneAccessSessionSnapshot) => void;
}

/** Host-bound protected-scene asset session. */
export interface SceneProtectedAssetSession {
  readonly sceneId: string;
  snapshot(): SceneAccessSessionSnapshot;
  isUrlInScope(url: string): boolean;
  ensureAccess(options?: {
    readonly forceRefresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<SceneAccessSessionSnapshot>;
  authorizeRequest(request: SceneAssetResourceRequest): Promise<CesiumResourceDescriptor>;
  fetchAsset(request: SceneAssetResourceRequest): Promise<Response>;
  createCesiumResourceFactory(options?: {
    readonly baseUrl?: string;
  }): (resourceUrl: string, signal?: AbortSignal) => Promise<CesiumResourceDescriptor>;
  dispose(): void;
  toJSON(): SceneAccessSessionSnapshot;
  toString(): string;
}

/** Typed error raised by protected-scene asset sessions; never embeds tokens. */
export class HonuaSceneAccessSessionError extends HonuaSdkError {
  public readonly reason: SceneAccessSessionErrorCode;
  public readonly statusCode?: number;

  public constructor(
    code: SceneAccessSessionErrorCode,
    message: string,
    options: { readonly statusCode?: number; readonly cause?: unknown } = {},
  ) {
    super("runtime.scene.access-session", message, {
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      context: { reason: code, ...(options.statusCode === undefined ? {} : { statusCode: options.statusCode }) },
    });
    this.name = "HonuaSceneAccessSessionError";
    this.reason = code;
    this.statusCode = options.statusCode;
  }
}

export class TransientSceneRefreshError extends HonuaSceneAccessSessionError {}

export interface ActiveEnvelope {
  readonly token: string;
  readonly expiresAtIso: string;
  readonly expiresAtMs: number;
  readonly refreshAfterIso: string;
  readonly refreshAfterMs: number;
  readonly scope: SceneAccessScope;
}
