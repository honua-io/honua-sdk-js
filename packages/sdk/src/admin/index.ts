/**
 * List the services of a Honua Server and read its health and version.
 * @packageDocumentation
 */

import { HonuaError } from "../errors.js";
import { clientTransport } from "../http.js";
import { parseBody, readReply, readReplyText, rejectFailure } from "../server-reply.js";
import type { HonuaClient } from "../types.js";

export interface AdminServiceSummary {
  readonly id: string;
  readonly name: string;
  readonly layerCount: number;
  readonly protocols: readonly string[];
}

export interface AdminHealthStatus {
  readonly status: string;
  readonly version?: string;
}

export interface AdminCompatibilityInfo {
  readonly serverVersion: string;
  readonly releaseChannel?: string;
  readonly adminApiMajor?: string;
  readonly metadataApiVersion?: string;
  readonly metadataSchemaVersion?: string;
}

export interface HonuaAdminClient {
  listServices(options?: { readonly signal?: AbortSignal }): Promise<readonly AdminServiceSummary[]>;
  health(options?: { readonly signal?: AbortSignal }): Promise<AdminHealthStatus>;
  compatibility(options?: { readonly signal?: AbortSignal }): Promise<AdminCompatibilityInfo>;
}

interface RawServiceSummary {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly serviceName?: unknown;
  readonly layerCount?: unknown;
  readonly protocols?: unknown;
  readonly enabledProtocols?: unknown;
}

interface RawServicesEnvelope {
  readonly services?: readonly RawServiceSummary[];
  readonly items?: readonly RawServiceSummary[];
  readonly data?: {
    readonly services?: readonly RawServiceSummary[];
    readonly items?: readonly RawServiceSummary[];
  };
}

interface RawCapabilitiesFields {
  readonly serverVersion?: unknown;
  readonly releaseChannel?: unknown;
  readonly adminApiMajor?: unknown;
  readonly metadataApiVersion?: unknown;
  readonly metadataSchemaVersion?: unknown;
  readonly compatibility?: RawCapabilitiesFields;
}

interface RawCapabilitiesEnvelope extends RawCapabilitiesFields {
  readonly data?: RawCapabilitiesFields;
}

function normalizeServiceSummary(raw: RawServiceSummary): AdminServiceSummary | null {
  const serviceName = typeof raw.serviceName === "string" ? raw.serviceName : undefined;
  const name = typeof raw.name === "string" ? raw.name : serviceName;
  if (!name) return null;
  const id = typeof raw.id === "string" ? raw.id : (serviceName ?? name);
  const rawProtocols = Array.isArray(raw.protocols)
    ? raw.protocols
    : Array.isArray(raw.enabledProtocols)
      ? raw.enabledProtocols
      : [];
  return {
    id,
    name,
    layerCount: typeof raw.layerCount === "number" ? raw.layerCount : 0,
    protocols: rawProtocols.filter((entry): entry is string => typeof entry === "string"),
  };
}

const CAPABILITIES_PATH = "/api/v1/admin/capabilities";
const HEALTH_PATH = "/healthz/ready";
const EXPECTED_VERSION_MSG = "an object with a serverVersion string";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidAdminReply(path: string, expected: string): HonuaError {
  return new HonuaError(`Unexpected ${path} reply: expected ${expected}`, {
    code: "honua.admin.invalid_reply",
    url: path,
  });
}

const optStr = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function readServerVersion(root: RawCapabilitiesFields, compat: RawCapabilitiesFields): string {
  for (const candidate of [compat.serverVersion, root.serverVersion]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  throw invalidAdminReply(CAPABILITIES_PATH, EXPECTED_VERSION_MSG);
}

function extractCompatibility(payload: unknown): AdminCompatibilityInfo {
  if (!isPlainRecord(payload)) throw invalidAdminReply(CAPABILITIES_PATH, EXPECTED_VERSION_MSG);
  const envelope = payload as RawCapabilitiesEnvelope;
  const root = isPlainRecord(envelope.data) ? envelope.data : envelope;
  const compat = isPlainRecord(root.compatibility) ? root.compatibility : root;
  const serverVersion = readServerVersion(root, compat);
  const releaseChannel = optStr(compat.releaseChannel);
  const adminApiMajor = optStr(compat.adminApiMajor);
  const metadataApiVersion = optStr(compat.metadataApiVersion);
  const metadataSchemaVersion = optStr(compat.metadataSchemaVersion);
  return {
    serverVersion,
    ...(releaseChannel !== undefined ? { releaseChannel } : {}),
    ...(adminApiMajor !== undefined ? { adminApiMajor } : {}),
    ...(metadataApiVersion !== undefined ? { metadataApiVersion } : {}),
    ...(metadataSchemaVersion !== undefined ? { metadataSchemaVersion } : {}),
  };
}

async function readHealthReply(response: Response, request: Parameters<typeof readReplyText>[1]) {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json")) {
    const body = await readReply<unknown>(response, request);
    if (!isPlainRecord(body) || typeof body.status !== "string" || !body.status.trim()) {
      throw invalidAdminReply(HEALTH_PATH, "an object with a status string");
    }
    return body as unknown as AdminHealthStatus;
  }
  const text = (await readReplyText(response, request)).trim();
  await rejectFailure(parseBody(text), request);
  return { status: text || (response.ok ? "Ready" : "Not Ready") };
}

export function createAdminClient(client: HonuaClient): HonuaAdminClient {
  const transport = clientTransport(client);

  return {
    async listServices(reqOpts) {
      const path = "/api/v1/admin/services";
      const payload = await transport.json<unknown>(path, { signal: reqOpts?.signal });
      if (!isPlainRecord(payload)) throw invalidAdminReply(path, "a services or items array");
      const env = payload as RawServicesEnvelope;
      const items = env.data?.items ?? env.data?.services ?? env.items ?? env.services;
      if (!Array.isArray(items)) return [];
      return items.map(normalizeServiceSummary).filter((entry): entry is AdminServiceSummary => entry !== null);
    },

    health(reqOpts) {
      return transport.request<AdminHealthStatus>(HEALTH_PATH, { signal: reqOpts?.signal }, readHealthReply);
    },

    async compatibility(reqOpts) {
      const payload = await transport.json<unknown>(CAPABILITIES_PATH, { signal: reqOpts?.signal });
      return extractCompatibility(payload);
    },
  };
}
