import {
  type CachedAuthCredentials,
  type NormalizedAuthProvider,
  isAuthCredentialsExpiring,
  normalizeAuthExpiresAtMs,
  normalizeAuthProvider,
  normalizeAuthRefreshSkewMs,
} from "./http-transport-helpers.js";
import { resolveAuthRefreshReason } from "./http-transport-helpers.js";
import type {
  HonuaAuthCredentials,
  HonuaAuthRefreshReason,
  HonuaAuthRevocationContext,
  HonuaClientOptions,
} from "./types.js";
import { authHeadersFromCredentials, mergeHeaders, normalizeAuthCredentials } from "./wire-shared.js";

/** Manages default headers, cached auth credentials, deduplicated refresh, and revocation. */
export class AuthCredentialStore {
  private readonly defaultHeaders: HeadersInit;
  private readonly authProvider: NormalizedAuthProvider | undefined;
  private readonly authRefreshSkewMs: number;
  private cache: CachedAuthCredentials | undefined;
  private refreshPromise: Promise<CachedAuthCredentials | undefined> | undefined;
  private generation = 0;

  public constructor(options: HonuaClientOptions) {
    const headers: Record<string, string> = {};
    if (options.apiKey) headers["X-API-Key"] = options.apiKey;
    if (options.bearerToken) headers.Authorization = `Bearer ${options.bearerToken}`;
    this.defaultHeaders = headers;
    this.authProvider = normalizeAuthProvider(options.auth);
    this.authRefreshSkewMs = normalizeAuthRefreshSkewMs(options.authRefreshSkewMs);
    this.authProvider?.onInvalidate?.(() => this.clear());
  }

  public get hasProvider(): boolean {
    return Boolean(this.authProvider);
  }

  public async composeHeaders(...headersList: Array<HeadersInit | undefined>): Promise<Record<string, string>> {
    const cached = await this.resolve({ forceRefresh: false });
    const authHeaders = cached ? authHeadersFromCredentials(cached.credentials) : undefined;
    return mergeHeaders(this.defaultHeaders, authHeaders, ...headersList);
  }

  public async getAuthToken(): Promise<string | undefined> {
    const headers = await this.composeHeaders();
    const authorization = headers.Authorization ?? headers.authorization;
    if (authorization) {
      return authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : authorization;
    }
    return headers["X-API-Key"] ?? headers["x-api-key"];
  }

  public async refresh(reason: HonuaAuthRefreshReason = "manual"): Promise<HonuaAuthCredentials | undefined> {
    return (await this.resolve({ forceRefresh: true, reason }))?.credentials;
  }

  public clear(): void {
    this.generation += 1;
    this.cache = undefined;
    this.refreshPromise = undefined;
  }

  public async revoke(context: HonuaAuthRevocationContext = { reason: "manual" }): Promise<void> {
    const cached = this.cache;
    this.cache = undefined;
    if (cached && this.authProvider?.revokeCredentials) {
      await this.authProvider.revokeCredentials(cached.credentials, context);
    }
  }

  private async resolve(options: {
    forceRefresh: boolean;
    reason?: HonuaAuthRefreshReason;
  }): Promise<CachedAuthCredentials | undefined> {
    if (!this.authProvider) return undefined;
    const cached = this.cache;
    if (!options.forceRefresh && cached && !isAuthCredentialsExpiring(cached, this.authRefreshSkewMs)) return cached;
    if (this.refreshPromise) return this.refreshPromise;
    const reason = options.reason ?? resolveAuthRefreshReason(cached);
    this.refreshPromise = this.load({
      reason,
      forceRefresh: options.forceRefresh,
      previousCredentials: cached?.credentials,
    });
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = undefined;
    }
  }

  private async load(input: {
    readonly reason: HonuaAuthRefreshReason;
    readonly forceRefresh: boolean;
    readonly previousCredentials: HonuaAuthCredentials | undefined;
  }): Promise<CachedAuthCredentials | undefined> {
    const generation = this.generation;
    const credentials = normalizeAuthCredentials(
      await this.authProvider?.getCredentials({
        reason: input.reason,
        forceRefresh: input.forceRefresh,
        ...(input.previousCredentials ? { previousCredentials: input.previousCredentials } : {}),
      }),
    );
    const cached: CachedAuthCredentials | undefined = credentials
      ? { credentials, expiresAtMs: normalizeAuthExpiresAtMs(credentials.expiresAt), receivedAtMs: Date.now() }
      : undefined;
    if (generation === this.generation) this.cache = cached;
    return cached;
  }
}
