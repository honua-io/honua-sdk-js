import {
  type RealtimeFeatureEvent,
  type RealtimeFeatureTransport,
  type RealtimeSubscriptionRequest,
  createHonuaServerRealtimeSubscription,
  decodeHonuaServerRealtimeEvent,
} from "@honua/sdk-js/realtime";
import { isFixtureRunId } from "../../../samples/scenarios/identifiers.mjs";

import { INCIDENT_LAYER_ID, INCIDENT_SOURCE_ID } from "./fixtures.js";
import { type FixtureIncidentTransport, createFixtureIncidentTransport } from "./realtime-fixture.js";
import { SAFE_DEMO_EDIT_SOURCE_ID, SAFE_DEMO_INCIDENT_ID } from "./safe-edit.js";
import type {
  IncidentEditReceipt,
  IncidentEditRequest,
  IncidentFeature,
  IncidentResetRequest,
  IncidentScenarioStep,
} from "./types.js";

export type IncidentRequestedTransportMode = "auto" | "live" | "replay" | "fixture-edit";
export type IncidentTransportMode = "live" | "replay" | "fixture-edit";
export type IncidentFixtureAuthorization = "authorized" | "unauthorized";

export interface IncidentTransportControls {
  readonly mode: IncidentTransportMode;
  readonly requestedMode: IncidentRequestedTransportMode;
  readonly fallbackReason?: string;
  readonly sourceIdentity: string;
  readonly safeDemoEditing: boolean;
  readonly authorized: boolean;
  step(): Promise<IncidentScenarioStep | undefined>;
  reconnect(): Promise<void>;
  resume(): Promise<void>;
  refresh(): Promise<void>;
  duplicateLast(): Promise<void>;
  reorderLast(): Promise<void>;
  staleCursor(): Promise<void>;
  edit(request: IncidentEditRequest): Promise<IncidentEditReceipt>;
  reset(request: IncidentResetRequest): Promise<IncidentEditReceipt>;
  simulateConcurrentUpdate(): Promise<IncidentFeature | undefined>;
  dispose(): void;
}

export interface IncidentTransportConfig {
  readonly requestedMode: IncidentRequestedTransportMode;
  readonly demoBaseUrl: string;
  readonly capabilitiesUrl: string;
  readonly streamUrl: string;
  readonly sourceIdentity: string;
  readonly layerId: number;
  readonly fixtureRunId?: string;
  readonly fixtureControlUrl?: string;
  readonly fixtureAuthorization?: IncidentFixtureAuthorization;
}

export interface ResolvedIncidentTransportConfig extends IncidentTransportConfig {
  readonly mode: IncidentTransportMode;
  readonly fallbackReason?: string;
  readonly capabilityObservedAt?: string;
}

export interface IncidentDashboardTransport {
  readonly transport: RealtimeFeatureTransport<IncidentFeature>;
  readonly controls: IncidentTransportControls;
  readonly request: RealtimeSubscriptionRequest;
}

export interface ResolveIncidentTransportOptions {
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface CreateIncidentDashboardTransportOptions {
  readonly fetchFn?: typeof fetch;
}

type ImportMetaWithOptionalEnvironment = ImportMeta & {
  readonly env?: Record<string, string | undefined>;
};

const DEFAULT_DEMO_BASE_URL = "https://demo.honua.io";
const DEFAULT_SOURCE_ID = "maui-incidents";
const DEFAULT_LAYER_ID = 0;
const RFC3339_INSTANT = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-](\d{2}):(\d{2}))$/;
const LEAP_SECOND_TRANSITIONS = new Set(
  [
    "1972-07-01",
    "1973-01-01",
    "1974-01-01",
    "1975-01-01",
    "1976-01-01",
    "1977-01-01",
    "1978-01-01",
    "1979-01-01",
    "1980-01-01",
    "1981-07-01",
    "1982-07-01",
    "1983-07-01",
    "1985-07-01",
    "1988-01-01",
    "1990-01-01",
    "1991-01-01",
    "1992-07-01",
    "1993-07-01",
    "1994-07-01",
    "1996-01-01",
    "1997-07-01",
    "1999-01-01",
    "2006-01-01",
    "2009-01-01",
    "2012-07-01",
    "2015-07-01",
    "2017-01-01",
  ].map((date) => Date.parse(`${date}T00:00:00Z`)),
);
const SENSITIVE_QUERY_KEY_TOKENS = new Set([
  "access_key",
  "access_key_id",
  "access_token",
  "api_key",
  "apikey",
  "auth_token",
  "authorization",
  "aws_access_key_id",
  "awsaccesskeyid",
  "bearer_token",
  "client_secret",
  "credential",
  "id_token",
  "key",
  "password",
  "private_key",
  "refresh_token",
  "sas",
  "secret",
  "sig",
  "signature",
  "subscription_key",
  "token",
  "x_amz_credential",
  "x_amz_signature",
  "x_api_key",
  "x_goog_signature",
]);

export function readIncidentTransportConfig(location: Location = window.location): IncidentTransportConfig {
  const params = new URLSearchParams(location.search);
  const env = {
    VITE_HONUA_INCIDENT_BASE_URL: (import.meta as ImportMetaWithOptionalEnvironment).env?.VITE_HONUA_INCIDENT_BASE_URL,
    VITE_HONUA_INCIDENT_CAPABILITIES_URL: (import.meta as ImportMetaWithOptionalEnvironment).env
      ?.VITE_HONUA_INCIDENT_CAPABILITIES_URL,
    VITE_HONUA_INCIDENT_LAYER_ID: (import.meta as ImportMetaWithOptionalEnvironment).env?.VITE_HONUA_INCIDENT_LAYER_ID,
    VITE_HONUA_INCIDENT_SOURCE_ID: (import.meta as ImportMetaWithOptionalEnvironment).env
      ?.VITE_HONUA_INCIDENT_SOURCE_ID,
    VITE_HONUA_INCIDENT_STREAM_URL: (import.meta as ImportMetaWithOptionalEnvironment).env
      ?.VITE_HONUA_INCIDENT_STREAM_URL,
    VITE_HONUA_INCIDENT_TRANSPORT: (import.meta as ImportMetaWithOptionalEnvironment).env
      ?.VITE_HONUA_INCIDENT_TRANSPORT,
  };
  const explicitMode = params.get("transport") ?? env?.VITE_HONUA_INCIDENT_TRANSPORT;
  const requestedMode = normalizeRequestedMode(explicitMode ?? "auto");
  const fixtureOrigin = requestedMode === "fixture-edit" ? sanitizedPublicUrl(location.origin) : undefined;
  const demoBaseUrl = sanitizedPublicUrl(
    params.get("baseUrl") ?? env?.VITE_HONUA_INCIDENT_BASE_URL ?? fixtureOrigin ?? DEFAULT_DEMO_BASE_URL,
  );
  const streamUrl = sanitizedPublicUrl(
    params.get("streamUrl") ?? env?.VITE_HONUA_INCIDENT_STREAM_URL ?? `${demoBaseUrl}/api/v1/streaming/features`,
  );
  const capabilitiesUrl = sanitizedPublicUrl(
    params.get("capabilitiesUrl") ??
      env?.VITE_HONUA_INCIDENT_CAPABILITIES_URL ??
      `${demoBaseUrl}/api/v1/streaming/features/capabilities`,
  );
  const layerId = Number.parseInt(params.get("layerId") ?? env?.VITE_HONUA_INCIDENT_LAYER_ID ?? "0", 10);
  let fixtureRunId: string | undefined;
  let fixtureControlUrl: string | undefined;
  let fixtureAuthorization: IncidentFixtureAuthorization | undefined;
  if (requestedMode === "fixture-edit") {
    const fixtureRunValues = params.getAll("fixtureRun");
    fixtureRunId = fixtureRunValues[0];
    if (fixtureRunValues.length !== 1 || !isFixtureRunId(fixtureRunId)) {
      throw new Error("Fixture-edit mode requires one explicit valid fixtureRun identifier.");
    }
    const expectedOrigin = new URL(fixtureOrigin ?? "").origin;
    for (const [description, endpoint] of [
      ["base", demoBaseUrl],
      ["stream", streamUrl],
      ["capabilities", capabilitiesUrl],
    ] as const) {
      if (new URL(endpoint).origin !== expectedOrigin) {
        throw new Error(`Fixture-edit ${description} endpoint must use the page's same origin.`);
      }
    }
    fixtureControlUrl = sanitizedPublicUrl(
      new URL(`/__fixture__/runs/${encodeURIComponent(fixtureRunId)}`, demoBaseUrl).toString(),
    );
    if (new URL(fixtureControlUrl).origin !== expectedOrigin) {
      throw new Error("Fixture-edit action endpoint must use the sanitized fixture origin.");
    }
    const fixtureAuthorizationValues = params.getAll("fixtureAuthorization");
    const requestedFixtureAuthorization = fixtureAuthorizationValues[0];
    if (
      fixtureAuthorizationValues.length > 1 ||
      (requestedFixtureAuthorization !== undefined &&
        requestedFixtureAuthorization !== "authorized" &&
        requestedFixtureAuthorization !== "unauthorized")
    ) {
      throw new Error("Fixture-edit mode requires one valid fixtureAuthorization value when provided.");
    }
    fixtureAuthorization = requestedFixtureAuthorization ?? "authorized";
  }
  return {
    requestedMode,
    demoBaseUrl,
    capabilitiesUrl,
    streamUrl,
    sourceIdentity: params.get("sourceId") ?? env?.VITE_HONUA_INCIDENT_SOURCE_ID ?? DEFAULT_SOURCE_ID,
    layerId: Number.isFinite(layerId) && layerId >= 0 ? layerId : DEFAULT_LAYER_ID,
    fixtureRunId,
    fixtureControlUrl,
    fixtureAuthorization,
  };
}

interface IncidentCapabilityProbeBody {
  readonly enabled?: boolean;
  readonly minimumEdition?: string;
  readonly type?: string;
  readonly capability?: string;
  readonly data?: { readonly enabled?: boolean; readonly minimumEdition?: string };
}

const EXPERIMENTAL_DISABLED_PROBLEM_TYPE = "honua:capability-experimental-disabled";

function formatIncidentCapabilityUnavailableReason(
  status: number,
  body: IncidentCapabilityProbeBody | undefined,
): string {
  if (body?.type === EXPERIMENTAL_DISABLED_PROBLEM_TYPE) {
    const capabilityName =
      typeof body.capability === "string" && body.capability.trim().length > 0
        ? body.capability.trim()
        : "realtime.feature-streams";
    return `Realtime capability '${capabilityName}' is preview-disabled on default server configuration (HTTP ${status}; ${EXPERIMENTAL_DISABLED_PROBLEM_TYPE}).`;
  }
  const capability = body?.data ?? body;
  const edition = capability?.minimumEdition ? `; requires ${capability.minimumEdition}` : "";
  return `Deployed realtime capability unavailable (HTTP ${status}${edition}).`;
}

function buildReplayFallback(
  config: IncidentTransportConfig,
  capabilityObservedAt: string,
  fallbackReason: string,
): ResolvedIncidentTransportConfig {
  return { ...config, mode: "replay", capabilityObservedAt, fallbackReason };
}

export async function resolveIncidentTransportConfig(
  config: IncidentTransportConfig,
  options: ResolveIncidentTransportOptions = {},
): Promise<ResolvedIncidentTransportConfig> {
  if (config.requestedMode === "fixture-edit") return { ...config, mode: "fixture-edit" };
  if (config.requestedMode === "replay") {
    return { ...config, mode: "replay", fallbackReason: "Replay was explicitly requested." };
  }
  if (config.requestedMode === "live") return { ...config, mode: "live" };

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 4_000);
  const capabilityObservedAt = new Date().toISOString();
  try {
    const response = await fetchFn(config.capabilitiesUrl, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => undefined)) as IncidentCapabilityProbeBody | undefined;
    const capability = body?.data ?? body;
    if (response.ok && capability?.enabled === true) {
      return { ...config, mode: "live", capabilityObservedAt };
    }
    return buildReplayFallback(
      config,
      capabilityObservedAt,
      formatIncidentCapabilityUnavailableReason(response.status, body),
    );
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "AbortError" ? "capability probe timed out" : "demo unreachable";
    return buildReplayFallback(config, capabilityObservedAt, `Deployed realtime capability unavailable (${reason}).`);
  } finally {
    clearTimeout(timeout);
  }
}

export function createIncidentDashboardTransport(
  config: ResolvedIncidentTransportConfig,
  options: CreateIncidentDashboardTransportOptions = {},
): IncidentDashboardTransport {
  if (config.mode === "live") {
    return {
      transport: createHonuaServerRealtimeSubscription<IncidentFeature>({
        url: config.streamUrl,
        decodeEvent: decodeIncidentServerEvent,
      }),
      controls: createReadOnlyControls(config),
      request: createIncidentRealtimeRequest(config.sourceIdentity, config.layerId, config.mode),
    };
  }

  if (config.mode === "fixture-edit") {
    if (!config.fixtureRunId || !config.fixtureControlUrl) {
      throw new Error("Fixture-edit transport requires an explicit run and same-origin action endpoint.");
    }
    const streamUrl = new URL(config.streamUrl);
    if (streamUrl.origin !== new URL(config.fixtureControlUrl).origin) {
      throw new Error("Fixture-edit stream and action endpoints must share the sanitized fixture origin.");
    }
    streamUrl.searchParams.set("run", config.fixtureRunId);
    return {
      transport: createHonuaServerRealtimeSubscription<IncidentFeature>({
        url: streamUrl.toString(),
        decodeEvent: decodeIncidentServerEvent,
      }),
      controls: createRemoteFixtureIncidentTransportControls(config, options.fetchFn ?? globalThis.fetch),
      request: createIncidentRealtimeRequest(INCIDENT_SOURCE_ID, INCIDENT_LAYER_ID, config.mode),
    };
  }
  const fixture = createFixtureIncidentTransport();
  return {
    transport: fixture,
    controls: createFixtureIncidentTransportControls(fixture, config),
    request: createIncidentRealtimeRequest(INCIDENT_SOURCE_ID, INCIDENT_LAYER_ID, config.mode),
  };
}

export function decodeIncidentServerEvent(payload: unknown): RealtimeFeatureEvent<IncidentFeature> {
  const event = decodeHonuaServerRealtimeEvent<IncidentFeature>(payload);
  switch (event.type) {
    case "snapshot":
      return {
        ...event,
        features: event.features.map((feature) => ({ ...feature, sourceId: INCIDENT_SOURCE_ID })),
      };
    case "upsert":
      return { ...event, feature: { ...event.feature, sourceId: INCIDENT_SOURCE_ID } };
    case "delete":
      return { ...event, sourceId: INCIDENT_SOURCE_ID };
    case "delta":
      return {
        ...event,
        upserts: event.upserts?.map((feature) => ({ ...feature, sourceId: INCIDENT_SOURCE_ID })),
        deletes: event.deletes?.map((feature) => ({ ...feature, sourceId: INCIDENT_SOURCE_ID })),
      };
    default:
      return event;
  }
}

function createIncidentRealtimeRequest(
  sourceId: string,
  layerId: string | number,
  channel: IncidentTransportMode,
): RealtimeSubscriptionRequest {
  return {
    requestId: "realtime-incident-dashboard",
    sourceId,
    layerId,
    mode: "snapshot-then-delta",
    metadata: {
      demo: "realtime-incident-dashboard",
      channel,
      livePreferred: true,
    },
  };
}

function createFixtureIncidentTransportControls(
  fixture: FixtureIncidentTransport,
  config: ResolvedIncidentTransportConfig,
): IncidentTransportControls {
  return {
    mode: config.mode,
    requestedMode: config.requestedMode,
    fallbackReason: config.fallbackReason,
    sourceIdentity: INCIDENT_SOURCE_ID,
    safeDemoEditing: false,
    authorized: false,
    step: async () => fixture.step(),
    reconnect: async () => fixture.reconnect(),
    resume: async () => fixture.resume(),
    refresh: async () => fixture.refresh(),
    duplicateLast: async () => fixture.duplicateLast(),
    reorderLast: async () => fixture.reorderLast(),
    staleCursor: async () => fixture.staleCursor(),
    edit: async (request) => fixture.edit(request),
    reset: async (request) => fixture.reset(request),
    simulateConcurrentUpdate: async () => fixture.simulateConcurrentUpdate(),
    dispose: () => undefined,
  };
}

function malformedActionResult(action: string): never {
  throw new Error(`Fixture action ${action} returned a malformed response.`);
}

function actionRecord(value: unknown, action: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) malformedActionResult(action);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) malformedActionResult(action);
  return value as Record<string, unknown>;
}

function exactActionKeys(record: Record<string, unknown>, allowed: readonly string[], action: string): void {
  if (Object.keys(record).some((key) => !allowed.includes(key))) malformedActionResult(action);
}

function actionString(value: unknown, action: string, maximum = 256): string {
  const containsControlCharacter =
    typeof value === "string" &&
    [...value].some((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127;
    });
  if (typeof value !== "string" || value.length < 1 || value.length > maximum || containsControlCharacter) {
    malformedActionResult(action);
  }
  return value;
}

function actionRevision(value: unknown, action: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) malformedActionResult(action);
  return value as number;
}

function isStrictRfc3339Instant(value: string): boolean {
  const match = RFC3339_INSTANT.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth[month - 1] ||
    hour > 23 ||
    minute > 59 ||
    second > 60 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    return false;
  }
  const parseable = second === 60 ? value.replace(/:60(?=(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$)/, ":59") : value;
  const parsed = Date.parse(parseable);
  if (!Number.isFinite(parsed)) return false;
  return second !== 60 || LEAP_SECOND_TRANSITIONS.has(Math.floor((parsed + 1_000) / 1_000) * 1_000);
}

function decodeIncidentFeatureResult(value: unknown, action: string): IncidentFeature {
  const incident = actionRecord(value, action);
  const required = [
    "id",
    "title",
    "type",
    "severity",
    "status",
    "assignedTo",
    "updatedAt",
    "reportedAt",
    "coordinate",
    "etaMinutes",
    "affectedAssets",
    "summary",
    "relatedRecords",
    "attachments",
  ] as const;
  exactActionKeys(incident, [...required, "revision", "safeDemoRecord"], action);
  if (required.some((key) => !Object.hasOwn(incident, key))) malformedActionResult(action);
  for (const name of ["id", "title", "type", "assignedTo"] as const) actionString(incident[name], action, 160);
  actionString(incident.summary, action, 1_024);
  if (!(["critical", "high", "medium", "low"] as const).includes(incident.severity as never)) {
    malformedActionResult(action);
  }
  if (!(["open", "assigned", "monitoring", "resolved"] as const).includes(incident.status as never)) {
    malformedActionResult(action);
  }
  for (const name of ["updatedAt", "reportedAt"] as const) {
    const timestamp = actionString(incident[name], action, 64);
    if (!isStrictRfc3339Instant(timestamp)) malformedActionResult(action);
  }
  if (
    !Array.isArray(incident.coordinate) ||
    incident.coordinate.length !== 2 ||
    !incident.coordinate.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  ) {
    malformedActionResult(action);
  }
  for (const name of ["etaMinutes", "affectedAssets"] as const) {
    if (!Number.isSafeInteger(incident[name]) || (incident[name] as number) < 0) malformedActionResult(action);
  }
  if (!Array.isArray(incident.relatedRecords) || incident.relatedRecords.length > 128) malformedActionResult(action);
  for (const value of incident.relatedRecords) {
    const related = actionRecord(value, action);
    exactActionKeys(related, ["id", "label", "status"], action);
    for (const name of ["id", "label", "status"] as const) actionString(related[name], action, 160);
  }
  if (!Array.isArray(incident.attachments) || incident.attachments.length > 128) malformedActionResult(action);
  for (const value of incident.attachments) {
    const attachment = actionRecord(value, action);
    exactActionKeys(attachment, ["id", "name", "kind"], action);
    for (const name of ["id", "name", "kind"] as const) actionString(attachment[name], action, 160);
  }
  const revision = incident.revision;
  if (revision !== undefined && (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1)) {
    malformedActionResult(action);
  }
  if (incident.safeDemoRecord !== undefined && typeof incident.safeDemoRecord !== "boolean") {
    malformedActionResult(action);
  }
  return incident as unknown as IncidentFeature;
}

function decodeStepResult(value: unknown): IncidentScenarioStep {
  const action = "step";
  const result = actionRecord(value, action);
  exactActionKeys(result, ["label", "kind", "event"], action);
  const label = actionString(result.label, action, 160);
  if (result.kind !== "upsert" && result.kind !== "delete") malformedActionResult(action);
  if (result.event === undefined) {
    return { label, description: "Shared harness scenario action.", kind: result.kind };
  }
  let event: RealtimeFeatureEvent<IncidentFeature>;
  try {
    event = decodeIncidentServerEvent(result.event);
  } catch {
    malformedActionResult(action);
  }
  if (event.type !== result.kind) malformedActionResult(action);
  if (event.sequence !== undefined && (!Number.isSafeInteger(event.sequence) || event.sequence < 0)) {
    malformedActionResult(action);
  }
  if (event.receivedAt !== undefined && !Number.isFinite(event.receivedAt)) malformedActionResult(action);
  if (event.type === "upsert") {
    const patch = actionRecord(event.feature, action);
    const incident = decodeIncidentFeatureResult(patch.feature, action);
    if (actionString(patch.id, action, 64) !== incident.id) malformedActionResult(action);
    return {
      label,
      description: "Shared harness scenario action.",
      kind: "upsert",
      incident,
      id: incident.id,
    };
  }
  const id = actionString(event.id, action, 64);
  return { label, description: "Shared harness scenario action.", kind: "delete", id };
}

function decodeActionAcknowledgement(value: unknown, action: string, property: string, allowFalse = false): void {
  const result = actionRecord(value, action);
  exactActionKeys(result, action === "refresh" ? [property, "event"] : [property], action);
  if (allowFalse ? typeof result[property] !== "boolean" : result[property] !== true) malformedActionResult(action);
}

function decodeEditReceipt(
  value: unknown,
  request: IncidentEditRequest | IncidentResetRequest,
  operation: "edit" | "reset",
): IncidentEditReceipt {
  const action = operation === "edit" ? "edit" : "reset-edit";
  const result = actionRecord(value, action);
  exactActionKeys(
    result,
    ["outcome", "operation", "idempotencyKey", "incident", "expectedRevision", "actualRevision", "reason", "code"],
    action,
  );
  const allowedOutcomes =
    operation === "edit"
      ? (["applied", "duplicate", "conflict", "blocked"] as const)
      : (["reset", "duplicate", "conflict", "blocked"] as const);
  if (!allowedOutcomes.includes(result.outcome as never) || result.operation !== operation) {
    malformedActionResult(action);
  }
  const idempotencyKey = actionString(result.idempotencyKey, action, 128);
  if (idempotencyKey !== request.idempotencyKey) malformedActionResult(action);
  const reason = actionString(result.reason, action, 512);
  const expectedRevision = actionRevision(result.expectedRevision, action);
  const actualRevision = actionRevision(result.actualRevision, action);
  if (
    operation === "edit" &&
    expectedRevision !== undefined &&
    expectedRevision !== (request as IncidentEditRequest).expectedRevision
  ) {
    malformedActionResult(action);
  }
  if (result.code !== undefined) actionString(result.code, action, 64);
  const incident = result.incident === undefined ? undefined : decodeIncidentFeatureResult(result.incident, action);
  if (incident && (incident.id !== request.incidentId || incident.safeDemoRecord !== true)) {
    malformedActionResult(action);
  }
  const committedOutcome = ["applied", "reset", "duplicate"].includes(result.outcome as string);
  if (committedOutcome) {
    if (
      !incident ||
      incident.revision === undefined ||
      actualRevision === undefined ||
      incident.revision !== actualRevision
    ) {
      malformedActionResult(action);
    }
    if (operation === "edit" && expectedRevision !== (request as IncidentEditRequest).expectedRevision) {
      malformedActionResult(action);
    }
  } else if (incident?.revision !== undefined && actualRevision !== undefined && incident.revision !== actualRevision) {
    malformedActionResult(action);
  }
  return {
    outcome: result.outcome as IncidentEditReceipt["outcome"],
    operation,
    idempotencyKey,
    reason,
    ...(incident ? { incident } : {}),
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
    ...(actualRevision === undefined ? {} : { actualRevision }),
  };
}

function decodeConcurrentEditResult(value: unknown): IncidentFeature {
  const action = "concurrent-edit";
  const result = actionRecord(value, action);
  exactActionKeys(result, ["incident"], action);
  const incident = decodeIncidentFeatureResult(result.incident, action);
  if (incident.id !== SAFE_DEMO_INCIDENT_ID || incident.safeDemoRecord !== true || incident.revision === undefined) {
    malformedActionResult(action);
  }
  return incident;
}

function createRemoteFixtureIncidentTransportControls(
  config: ResolvedIncidentTransportConfig,
  fetchFn: typeof fetch,
): IncidentTransportControls {
  const controlUrl = config.fixtureControlUrl;
  if (!controlUrl || !config.fixtureRunId) throw new Error("Fixture-edit controls require an explicit fixture run.");
  const controlOrigin = new URL(controlUrl).origin;
  if (controlOrigin !== new URL(config.demoBaseUrl).origin || controlOrigin !== new URL(config.streamUrl).origin) {
    throw new Error("Fixture-edit action endpoint must remain on the sanitized fixture origin.");
  }
  const controller = new AbortController();
  let disposed = false;

  async function action(name: string, body: object = {}): Promise<unknown> {
    if (disposed) throw new DOMException("Fixture-edit controls are disposed.", "AbortError");
    const actionUrl = new URL(`${controlUrl}/actions/${name}`);
    if (actionUrl.origin !== controlOrigin)
      throw new Error("Fixture-edit action escaped the sanitized fixture origin.");
    const response = await fetchFn(actionUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const result: unknown = await response.json().catch(() => undefined);
    const domainConflict =
      response.status === 409 &&
      (name === "edit" || name === "reset-edit") &&
      typeof result === "object" &&
      result !== null;
    if ((!response.ok && !domainConflict) || result === undefined) {
      throw new Error(`Fixture action ${name} failed with HTTP ${response.status}.`);
    }
    return result;
  }

  return {
    mode: "fixture-edit",
    requestedMode: config.requestedMode,
    sourceIdentity: SAFE_DEMO_EDIT_SOURCE_ID,
    safeDemoEditing: true,
    authorized: config.fixtureAuthorization !== "unauthorized",
    async step() {
      return decodeStepResult(await action("step"));
    },
    async reconnect() {
      decodeActionAcknowledgement(await action("reconnect"), "reconnect", "reconnecting");
    },
    async resume() {
      decodeActionAcknowledgement(await action("resume"), "resume", "resumed");
    },
    async refresh() {
      decodeActionAcknowledgement(await action("refresh"), "refresh", "refreshed");
    },
    async duplicateLast() {
      decodeActionAcknowledgement(await action("duplicate-event"), "duplicate-event", "duplicated", true);
    },
    async reorderLast() {
      decodeActionAcknowledgement(await action("reorder-event"), "reorder-event", "reordered");
    },
    async staleCursor() {
      decodeActionAcknowledgement(await action("stale-cursor"), "stale-cursor", "staleCursorInjected");
    },
    edit: async (request) => decodeEditReceipt(await action("edit", request), request, "edit"),
    reset: async (request) => decodeEditReceipt(await action("reset-edit", request), request, "reset"),
    async simulateConcurrentUpdate() {
      return decodeConcurrentEditResult(await action("concurrent-edit"));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
    },
  };
}

function createReadOnlyControls(config: ResolvedIncidentTransportConfig): IncidentTransportControls {
  const blocked = (operation: "edit" | "reset", idempotencyKey: string): IncidentEditReceipt => ({
    outcome: "blocked",
    operation,
    idempotencyKey,
    reason: "Live editing is disabled until the server advertises an isolated resettable demo-edit profile.",
  });
  return {
    mode: "live",
    requestedMode: config.requestedMode,
    sourceIdentity: config.sourceIdentity,
    safeDemoEditing: false,
    authorized: false,
    step: async () => undefined,
    reconnect: async () => undefined,
    resume: async () => undefined,
    refresh: async () => undefined,
    duplicateLast: async () => undefined,
    reorderLast: async () => undefined,
    staleCursor: async () => undefined,
    edit: async (request) => blocked("edit", request.idempotencyKey),
    reset: async (request) => blocked("reset", request.idempotencyKey),
    simulateConcurrentUpdate: async () => undefined,
    dispose: () => undefined,
  };
}

function normalizeRequestedMode(value: string | undefined): IncidentRequestedTransportMode {
  if (value === "fixture" || value === "fixture-edit") return "fixture-edit";
  if (value === "replay") return "replay";
  if (value === "cloud" || value === "live") return "live";
  return "auto";
}

function normalizeQueryKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function isSensitiveQueryKey(name: string): boolean {
  const normalized = normalizeQueryKey(name);
  return [...SENSITIVE_QUERY_KEY_TOKENS].some(
    (candidate) => normalized === candidate || normalized.endsWith(`_${candidate}`),
  );
}

function sanitizedPublicUrl(value: string): string {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol)) throw new Error("Incident endpoint must use HTTP(S).");
  if (url.username || url.password) throw new Error("Incident endpoint must not contain credentials.");
  for (const key of url.searchParams.keys()) {
    if (isSensitiveQueryKey(key)) {
      throw new Error("Incident endpoint must not contain credential query parameters.");
    }
  }
  url.hash = "";
  return url.href.replace(/\/$/, "");
}
