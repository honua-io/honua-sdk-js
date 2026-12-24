import { HonuaCapabilityNotSupportedError } from "./errors.js";
import { layerAddress } from "./layer.js";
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

function geoServicesCapabilities(supported: SourceCapabilities, value: string) {
  const advertised = new Set(
    value
      .toLowerCase()
      .split(",")
      .map((entry) => entry.trim()),
  );
  const allows = (action: string) => advertised.has("editing") || advertised.has(action);
  const query = advertised.has("query");
  return {
    allows,
    caps: {
      ...supported,
      query,
      filter: query,
      spatialFilter: query,
      count: query,
      extent: query,
      pagination: query,
      edit: supported.edit && ["create", "update", "delete"].some(allows),
    },
  };
}

/** A server may narrow the adapter's capabilities. Never enable an operation with no adapter. */
export function remoteCapabilities(protocol: SourceProtocol, base: string, id: string) {
  const gs = protocol === "geoservices";
  const writable = protocol === "wfs" || (gs && !/\/MapServer\//i.test(base));
  const supported = {
    ...DEFAULT_CAPS,
    edit: writable,
    spatialFilter: protocol !== "wfs",
    stream: gs && !!layerAddress(base),
  };
  let state = { caps: supported, allows: (_action: string) => true };
  return {
    get caps() {
      return state.caps;
    },
    inspect(value: unknown) {
      if (gs && typeof value === "string") state = geoServicesCapabilities(supported, value);
      return state.caps;
    },
    requireEdits(edits: FeatureEdits<Record<string, unknown>>) {
      requireCap("edit", { caps: state.caps, protocol, id });
      for (const [items, action] of [
        ["adds", "create"],
        ["updates", "update"],
        ["deletes", "delete"],
      ] as const) {
        if (edits[items]?.length && !state.allows(action))
          throw new HonuaCapabilityNotSupportedError(action, protocol, id);
      }
    },
  };
}
