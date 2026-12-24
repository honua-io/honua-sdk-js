/**
 * List the services of a Honua Server and read its health and version.
 * @packageDocumentation
 */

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

function extractCompatibility(payload: RawCapabilitiesEnvelope): AdminCompatibilityInfo {
  const root = payload.data ?? payload;
  const compat = root.compatibility ?? root;
  const serverVersion =
    typeof compat.serverVersion === "string"
      ? compat.serverVersion
      : typeof root.serverVersion === "string"
        ? root.serverVersion
        : "";
  return {
    serverVersion,
    ...(typeof compat.releaseChannel === "string" ? { releaseChannel: compat.releaseChannel } : {}),
    ...(typeof compat.adminApiMajor === "string" ? { adminApiMajor: compat.adminApiMajor } : {}),
    ...(typeof compat.metadataApiVersion === "string" ? { metadataApiVersion: compat.metadataApiVersion } : {}),
    ...(typeof compat.metadataSchemaVersion === "string"
      ? { metadataSchemaVersion: compat.metadataSchemaVersion }
      : {}),
  };
}

export function createAdminClient(client: HonuaClient): HonuaAdminClient {
  const transport = clientTransport(client);

  return {
    async listServices(reqOpts) {
      const payload = await transport.json<RawServicesEnvelope>("/api/v1/admin/services", {
        signal: reqOpts?.signal,
      });
      const items = payload.data?.items ?? payload.data?.services ?? payload.items ?? payload.services;
      if (!Array.isArray(items)) return [];
      return items.map(normalizeServiceSummary).filter((entry): entry is AdminServiceSummary => entry !== null);
    },

    async health(reqOpts) {
      return transport.request<AdminHealthStatus>(
        "/healthz/ready",
        { signal: reqOpts?.signal },
        async (response, request) => {
          const contentType = response.headers.get("content-type") ?? "";
          if (contentType.includes("json")) {
            return readReply<AdminHealthStatus>(response, request);
          }
          const text = (await readReplyText(response, request)).trim();
          await rejectFailure(parseBody(text), request);
          return { status: text || (response.ok ? "Ready" : "Not Ready") };
        },
      );
    },

    async compatibility(reqOpts) {
      const payload = await transport.json<RawCapabilitiesEnvelope>("/api/v1/admin/capabilities", {
        signal: reqOpts?.signal,
      });
      return extractCompatibility(payload);
    },
  };
}
