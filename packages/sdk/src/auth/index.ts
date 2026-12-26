/**
 * Browser OAuth2 authorization-code + PKCE helpers, in-memory credential storage,
 * and single-flight token refresh.
 * @packageDocumentation
 */

import { HonuaValidationError } from "../errors.js";
import { clientTransport } from "../http.js";
import type { HonuaClient } from "../types.js";

const DEFAULT_CLOCK_SKEW_MS = 60_000;
const MS_PER_SECOND = 1000;
const VERIFIER_BYTES = 32;
const STATE_BYTES = 16;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface PkcePair {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
}

export interface StoredCredential {
  readonly accessToken: string;
  readonly tokenType: string;
  readonly refreshToken?: string;
  readonly expiresAt?: number;
  readonly scope?: string;
  readonly idToken?: string;
}

export interface CredentialStore {
  get(key: string): StoredCredential | undefined;
  set(key: string, value: StoredCredential): void;
  delete(key: string): void;
}

export interface AuthorizationUrlOptions {
  readonly authorizationEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes?: readonly string[];
  readonly extraParams?: Readonly<Record<string, string>>;
}

export interface TokenExchangeOptions {
  readonly tokenEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly code: string;
  readonly codeVerifier: string;
  readonly expectedState: string;
  readonly receivedState: string;
  readonly signal?: AbortSignal;
}

interface RawTokenResponse {
  readonly access_token?: unknown;
  readonly token_type?: unknown;
  readonly expires_in?: unknown;
  readonly refresh_token?: unknown;
  readonly scope?: unknown;
  readonly id_token?: unknown;
}

function requireCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new HonuaValidationError("WebCrypto (globalThis.crypto.subtle) is required for PKCE");
  }
  return globalThis.crypto;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
  return encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomBase64Url(length: number): string {
  const bytes = new Uint8Array(length);
  requireCrypto().getRandomValues(bytes);
  return toBase64Url(bytes);
}

function requireSafeEndpoint(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HonuaValidationError(`${label} must be a valid URL`);
  }
  const isLoopback = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !isLoopback) {
    throw new HonuaValidationError(`${label} must use https:// (or loopback http://)`);
  }
  return url;
}

/** Generate a fresh PKCE verifier and S256 challenge using WebCrypto. */
export async function createPkcePair(): Promise<PkcePair> {
  const codeVerifier = randomBase64Url(VERIFIER_BYTES);
  const digest = await requireCrypto().subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  return { codeVerifier, codeChallenge: toBase64Url(new Uint8Array(digest)), codeChallengeMethod: "S256" };
}

/** Generate a random CSRF `state` token for an authorization redirect. */
export function createStateToken(): string {
  return randomBase64Url(STATE_BYTES);
}

/** Create an in-memory credential store (tokens are not persisted to Web Storage). */
export function createInMemoryCredentialStore(): CredentialStore {
  const entries = new Map<string, StoredCredential>();
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
    },
    delete: (key) => {
      entries.delete(key);
    },
  };
}

/** Return true when a credential is missing or within `clockSkewMs` of expiring. */
export function isCredentialExpired(
  credential: StoredCredential | undefined,
  clockSkewMs = DEFAULT_CLOCK_SKEW_MS,
): boolean {
  if (!credential) return true;
  return credential.expiresAt !== undefined && Date.now() + clockSkewMs >= credential.expiresAt;
}

/** Build an OAuth2 authorization-code + PKCE redirect URL. */
export function buildAuthorizationUrl(options: AuthorizationUrlOptions, pkce: PkcePair, state: string): string {
  const url = requireSafeEndpoint(options.authorizationEndpoint, "authorizationEndpoint");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("code_challenge", pkce.codeChallenge);
  url.searchParams.set("code_challenge_method", pkce.codeChallengeMethod);
  url.searchParams.set("state", state);
  if (options.scopes?.length) url.searchParams.set("scope", options.scopes.join(" "));
  for (const [key, value] of Object.entries(options.extraParams ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

function parseCredential(payload: RawTokenResponse): StoredCredential {
  if (typeof payload.access_token !== "string" || !payload.access_token) {
    throw new HonuaValidationError("Token endpoint response is missing access_token");
  }
  const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : undefined;
  return {
    accessToken: payload.access_token,
    tokenType: typeof payload.token_type === "string" ? payload.token_type : "Bearer",
    ...(typeof payload.refresh_token === "string" ? { refreshToken: payload.refresh_token } : {}),
    ...(expiresIn !== undefined && Number.isFinite(expiresIn)
      ? { expiresAt: Date.now() + expiresIn * MS_PER_SECOND }
      : {}),
    ...(typeof payload.scope === "string" ? { scope: payload.scope } : {}),
    ...(typeof payload.id_token === "string" ? { idToken: payload.id_token } : {}),
  };
}

/** Exchange an authorization code for tokens using the client's transport with `retries: 0`. */
export async function exchangeAuthorizationCode(
  client: HonuaClient,
  options: TokenExchangeOptions,
): Promise<StoredCredential> {
  if (!options.expectedState || options.expectedState !== options.receivedState) {
    throw new HonuaValidationError("OAuth2 state mismatch; aborting token exchange");
  }
  const url = requireSafeEndpoint(options.tokenEndpoint, "tokenEndpoint");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    code: options.code,
    code_verifier: options.codeVerifier,
  });
  const payload = await clientTransport(client).json<RawTokenResponse>(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
    signal: options.signal,
    retries: 0,
  });
  return parseCredential(payload);
}

/** Share one in-flight token refresh promise across concurrent callers. */
export function createSingleFlightRefresher<T>(refresh: () => Promise<T>): () => Promise<T> {
  let inflight: Promise<T> | null = null;
  return () => {
    if (inflight) return inflight;
    inflight = refresh().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}
