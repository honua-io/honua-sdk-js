/**
 * What a queued edit was authored against, and the classes of drift a replay
 * preflight can find between that and the server it is about to write to.
 *
 * The queue already pins an edit to its source and authorization partition.
 * These pins add the three things that can move underneath an edit while the
 * device is offline — the source schema, the offline plan that admitted the
 * edit, and the server version of the feature the edit was based on — so a
 * replay pass can refuse to write over a change it never saw instead of
 * silently letting the last writer win.
 *
 * @experimental
 * @module
 */

import { screenPersistedString } from "./credential-screen.js";

export interface OfflineEditPins {
  /** Digest of the source schema the edit was authored against. */
  readonly schemaDigest: `sha256:${string}`;
  /** Digest of the offline plan (region package or manifest) that admitted the edit. */
  readonly planDigest?: `sha256:${string}`;
  /**
   * Opaque server version of the feature the edit was based on — the value a
   * preflight observes for the same feature now. Absent for an add, which has
   * no remote base.
   */
  readonly baseVersion?: string;
}

/**
 * Why a replay preflight held an edit back as a conflict. A conflict the
 * server reported through the replay transport carries no class.
 */
export type OfflineEditConflictClass =
  /** The remote feature changed after the edit's pinned base version. */
  | "remote-modified"
  /** The remote feature does not exist, so an update or delete has nothing to apply to. */
  | "remote-deleted"
  /** The source schema changed after the edit was authored. */
  | "schema-drift"
  /** The offline plan that admitted the edit changed. */
  | "plan-drift";

export const OFFLINE_EDIT_CONFLICT_CLASSES: readonly OfflineEditConflictClass[] = Object.freeze([
  "remote-modified",
  "remote-deleted",
  "schema-drift",
  "plan-drift",
]);

const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const PIN_KEYS = new Set(["schemaDigest", "planDigest", "baseVersion"]);
const MAX_VERSION_LENGTH = 1024;

export function isOfflineEditConflictClass(value: unknown): value is OfflineEditConflictClass {
  return typeof value === "string" && (OFFLINE_EDIT_CONFLICT_CLASSES as readonly string[]).includes(value);
}

export function isOfflineEditDigest(value: unknown): value is `sha256:${string}` {
  return typeof value === "string" && DIGEST_PATTERN.test(value);
}

/** A normalized, credential-free opaque version token. */
export function isOfflineEditVersionToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_VERSION_LENGTH &&
    value.trim() === value &&
    screenPersistedString(value, "identity") === undefined
  );
}

/** Validate pins read back from storage or supplied by a caller, without trusting their shape. */
export function isStoredOfflineEditPins(value: unknown): value is OfflineEditPins {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !PIN_KEYS.has(key))) return false;
  if (!isOfflineEditDigest(record.schemaDigest)) return false;
  if (record.planDigest !== undefined && !isOfflineEditDigest(record.planDigest)) return false;
  return record.baseVersion === undefined || isOfflineEditVersionToken(record.baseVersion);
}

/** The provenance members a stored conflict resolution may carry beyond its choice. */
export function isStoredResolutionProvenance(value: Record<string, unknown>): boolean {
  if (value.conflictClass !== undefined && !isOfflineEditConflictClass(value.conflictClass)) return false;
  return value.acceptedRemoteVersion === undefined || isOfflineEditVersionToken(value.acceptedRemoteVersion);
}

/** A detached copy of validated pins, with absent members left absent. */
export function copyOfflineEditPins(pins: OfflineEditPins): OfflineEditPins {
  return Object.freeze({
    schemaDigest: pins.schemaDigest,
    ...(pins.planDigest === undefined ? {} : { planDigest: pins.planDigest }),
    ...(pins.baseVersion === undefined ? {} : { baseVersion: pins.baseVersion }),
  });
}
