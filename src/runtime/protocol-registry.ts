/**
 * One idempotent MapLibre protocol registry, shared by every scheme the runtime
 * auto-registers.
 *
 * MapLibre's protocol table is process-global, so registration has to be
 * idempotent, deduplicated across concurrently loading maps, and keyed by scheme
 * rather than by whichever protocol happened to register last. This module owns
 * that bookkeeping once; `pmtiles-protocol.ts` and `offline-region-protocol.ts`
 * are thin policies over it that decide *what* handler a scheme gets and *when* a
 * style needs it.
 *
 * The `maplibre-gl` slice stays injectable so every wiring path is unit-testable
 * without the real peer.
 *
 * @module
 */

import {
  type MaplibreProtocolRegistrar,
  isMaplibreProtocolRegistered,
  registerMaplibreProtocol,
  registerMaplibreProtocolLazy,
  resetMaplibreProtocol,
  styleUsesProtocolScheme,
} from "./protocol-registry-core.js";

export {
  type MaplibreProtocolRegistrar,
  isMaplibreProtocolRegistered,
  registerMaplibreProtocol,
  resetMaplibreProtocol,
  styleUsesProtocolScheme,
};

/**
 * Resolve the MapLibre `addProtocol` registrar from the lazily-imported module.
 * MapLibre 6 is ESM-only and exposes it as a named export; MapLibre 5 may also
 * surface it off the default namespace depending on how the host bundles the
 * UMD build. Accept either so this works across the `^5 || ^6` peer range.
 */
export async function loadMaplibreRegistrar(): Promise<MaplibreProtocolRegistrar> {
  // Name the consumed exports so bundlers can discard unrelated renderer controls.
  // Returning an opaque module namespace retains every MapLibre export.
  const {
    addProtocol,
    removeProtocol,
    default: legacy,
  } = (await import("maplibre-gl")) as unknown as {
    addProtocol?: MaplibreProtocolRegistrar["addProtocol"];
    removeProtocol?: MaplibreProtocolRegistrar["removeProtocol"];
    default?: MaplibreProtocolRegistrar;
  };
  if (typeof addProtocol === "function") {
    return { addProtocol, removeProtocol };
  }
  if (legacy && typeof legacy.addProtocol === "function") {
    return legacy;
  }
  throw new Error(
    "maplibre-gl does not expose addProtocol(); install maplibre-gl 5.x or 6.x (the SDK peer range is ^5.0.0 || ^6.0.0).",
  );
}

/**
 * Register `scheme` once, building its handler only when it is actually needed.
 *
 * Repeated calls — including from several maps loading at the same time — share
 * one registration and one in-flight build per scheme. A failed build is not
 * remembered, so a later call can retry.
 */
export async function ensureMaplibreProtocol(options: {
  readonly scheme: string;
  /** Built at most once per scheme, and only when the scheme is not registered. */
  readonly createHandler: () => unknown | Promise<unknown>;
  readonly maplibre?: MaplibreProtocolRegistrar;
}): Promise<void> {
  if (options.maplibre) {
    return registerMaplibreProtocol({
      scheme: options.scheme,
      createHandler: options.createHandler,
      maplibre: options.maplibre,
    });
  }
  return registerMaplibreProtocolLazy({
    scheme: options.scheme,
    createHandler: options.createHandler,
    resolveRegistrar: loadMaplibreRegistrar,
  });
}
