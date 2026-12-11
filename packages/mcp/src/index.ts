import { createHonua } from "@honua/sdk";
import { COMPACT_MCP_TOOLS, type HonuaMcpToolDefinition, assertSafeOriginUrl } from "./tools.js";

export interface HonuaMcpServerOptions {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly allowLoopback?: boolean;
}

export interface HonuaMcpServer {
  readonly offline: boolean;
  listTools(): readonly HonuaMcpToolDefinition[];
  callTool(name: string, args?: Readonly<Record<string, unknown>>): Promise<unknown>;
  dispose(): Promise<void>;
}

/**
 * Offline-first Honua MCP server facade: boots with zero `baseUrl` required
 * and defaults to the compact tool profile.
 */
export function createHonuaMcpServer(options: HonuaMcpServerOptions = {}): HonuaMcpServer {
  const client = createHonua({ baseUrl: options.baseUrl, apiKey: options.apiKey });
  const offline = !options.baseUrl;

  return {
    offline,

    listTools() {
      return COMPACT_MCP_TOOLS;
    },

    async callTool(name, args = {}) {
      const def = COMPACT_MCP_TOOLS.find((t) => t.name === name);
      if (!def) {
        throw new Error(`Unknown MCP tool: "${name}"`);
      }
      if (def.requiresServer && offline) {
        return {
          ok: false,
          code: "honua.mcp.server_not_configured",
          message: `Tool "${name}" requires HONUA_BASE_URL (or baseUrl option). Offline docs and cloud-native tools remain available.`,
        };
      }
      if (name === "honua_inspect_source") {
        const url = String(args.url ?? "");
        assertSafeOriginUrl(url, options.allowLoopback);
        const source = await client.open(url);
        return source.inspect();
      }
      if (name === "honua_docs_search") {
        const query = String(args.query ?? "").toLowerCase();
        return {
          ok: true,
          query,
          matches: [
            {
              id: "hello-map",
              summary: 'createHonua({ baseUrl }) -> honua.mount("#map", { source, center, zoom, popup })',
            },
            { id: "cloud-native", summary: "honua.open(url) supports GeoParquet 2.0, PMTiles, COG, STAC, OGC API" },
            { id: "realtime", summary: "honua.stream(source) with onZoneEnter(zones) and Symbol.asyncDispose" },
          ].filter((item) => !query || item.id.includes(query) || item.summary.toLowerCase().includes(query)),
        };
      }
      return { ok: true, tool: name };
    },

    async dispose() {
      await client.dispose();
    },
  };
}

export { COMPACT_MCP_TOOLS, assertSafeOriginUrl } from "./tools.js";
export type { HonuaMcpToolDefinition, McpToolAnnotations } from "./tools.js";
