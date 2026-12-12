import { createHttpTransport } from "../http.js";
import type { HonuaOptions } from "../types.js";

export interface AdminServiceSummary {
  readonly id: string;
  readonly name: string;
  readonly layerCount: number;
  readonly protocols: readonly string[];
}

export interface HonuaAdminClient {
  listServices(options?: { readonly signal?: AbortSignal }): Promise<readonly AdminServiceSummary[]>;
  health(options?: { readonly signal?: AbortSignal }): Promise<{ readonly status: string; readonly version?: string }>;
}

export function createAdminClient(options: HonuaOptions): HonuaAdminClient {
  const transport = createHttpTransport(options);

  return {
    async listServices(reqOpts) {
      const payload = await transport.json<{ services?: AdminServiceSummary[] }>("/api/v1/admin/services", {
        signal: reqOpts?.signal,
      });
      return Array.isArray(payload.services) ? payload.services : [];
    },

    async health(reqOpts) {
      return transport.json<{ status: string; version?: string }>("/healthz/ready", {
        signal: reqOpts?.signal,
      });
    },
  };
}
