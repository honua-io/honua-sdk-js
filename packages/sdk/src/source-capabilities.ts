import { HonuaCapabilityNotSupportedError } from "./errors.js";
import type { FeatureEdits, SourceCapabilities, SourceProtocol } from "./types.js";

export const DEFAULT_CAPS: SourceCapabilities = {
  query: true,
  filter: true,
  spatialFilter: true,
  pagination: true,
  count: true,
  extent: true,
  edit: true,
  stream: true,
  vectorTiles: false,
  rasterTiles: false,
};

export function requireCap(
  cap: keyof SourceCapabilities,
  ctx: { readonly caps: SourceCapabilities; readonly protocol: SourceProtocol; readonly id: string },
): void {
  if (!ctx.caps[cap]) throw new HonuaCapabilityNotSupportedError(cap, ctx.protocol, ctx.id);
}

/** A server may narrow the adapter's capabilities. Never enable an operation with no adapter. */
export function remoteCapabilities(protocol: SourceProtocol, base: string, id: string) {
  const gs = protocol === "geoservices";
  const writable = protocol === "honua" || protocol === "wfs" || (gs && !/\/MapServer\//i.test(base));
  const supported = {
    ...DEFAULT_CAPS,
    spatialFilter: protocol !== "odata",
    edit: writable,
    stream: protocol === "honua" || protocol === "ogc",
  };
  let caps = supported;
  let advertised: Set<string> | undefined;
  const allows = (action: string) => !advertised || advertised.has("editing") || advertised.has(action);
  return {
    get caps() {
      return caps;
    },
    inspect(value: unknown) {
      if (gs && typeof value === "string") {
        advertised = new Set(
          value
            .toLowerCase()
            .split(",")
            .map((entry) => entry.trim()),
        );
        const query = advertised.has("query");
        caps = {
          ...supported,
          query,
          filter: query,
          spatialFilter: query,
          count: query,
          extent: query,
          pagination: query,
          edit: writable && ["create", "update", "delete"].some(allows),
        };
      }
      return caps;
    },
    requireEdits(edits: FeatureEdits<Record<string, unknown>>) {
      requireCap("edit", { caps, protocol, id });
      for (const [items, action] of [
        ["adds", "create"],
        ["updates", "update"],
        ["deletes", "delete"],
      ] as const) {
        if (edits[items]?.length && !allows(action)) throw new HonuaCapabilityNotSupportedError(action, protocol, id);
      }
    },
  };
}
