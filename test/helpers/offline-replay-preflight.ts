import type { OfflineEditReplayPreflight } from "../../src/offline/index.js";

export const AUTHORIZATION_SCOPE = `sha256:${"a".repeat(64)}` as const;
export const PARTITION = { authorizationScopeDigest: AUTHORIZATION_SCOPE, sourceId: "incidents" } as const;

/** A preflight that observes the same authorization scope the edits were queued under and nothing else. */
export function unchangedScopePreflight(authorizationScopeDigest: `sha256:${string}`): OfflineEditReplayPreflight {
  return () => ({ authorizationScopeDigest });
}

export const PASS_OPTIONS = {
  ...PARTITION,
  workerId: "replay-worker",
  limit: 100,
  leaseDurationMs: 60_000,
  conflictPolicy: "manual",
  preflight: unchangedScopePreflight(AUTHORIZATION_SCOPE),
} as const;
