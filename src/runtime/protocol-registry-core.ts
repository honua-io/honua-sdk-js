/**
 * Dependency-free MapLibre protocol registry core shared by callers that
 * already hold a caller-injected `MaplibreProtocolRegistrar` (zero
 * `import("maplibre-gl")` fallback).
 *
 * @module
 */

/** The MapLibre `addProtocol` / `removeProtocol` surface this module drives. */
export interface MaplibreProtocolRegistrar {
  addProtocol(scheme: string, handler: unknown): void;
  removeProtocol?(scheme: string): void;
}

interface Registration {
  readonly registrar: MaplibreProtocolRegistrar;
  readonly handler: unknown;
}

const registrations = new Map<string, Registration>();
const inFlight = new Map<string, Promise<void>>();

/**
 * Register `scheme` once against an already-provided MapLibre registrar,
 * without referencing the lazy `import("maplibre-gl")` fallback.
 */
export async function registerMaplibreProtocol(options: {
  readonly scheme: string;
  readonly createHandler: () => unknown | Promise<unknown>;
  readonly maplibre: MaplibreProtocolRegistrar;
}): Promise<void> {
  const scheme = options.scheme;
  if (typeof scheme !== "string" || scheme.length === 0) throw new TypeError("A protocol scheme is required.");
  if (registrations.has(scheme)) return;
  const pending = inFlight.get(scheme);
  if (pending) return pending;

  const run = (async () => {
    const handler = await options.createHandler();
    options.maplibre.addProtocol(scheme, handler);
    registrations.set(scheme, { registrar: options.maplibre, handler });
  })();
  inFlight.set(scheme, run);
  try {
    await run;
  } finally {
    inFlight.delete(scheme);
  }
}

/**
 * Register `scheme` once, resolving the registrar lazily when not supplied.
 */
export async function registerMaplibreProtocolLazy(options: {
  readonly scheme: string;
  readonly createHandler: () => unknown | Promise<unknown>;
  readonly resolveRegistrar: () => Promise<MaplibreProtocolRegistrar>;
}): Promise<void> {
  const scheme = options.scheme;
  if (typeof scheme !== "string" || scheme.length === 0) throw new TypeError("A protocol scheme is required.");
  if (registrations.has(scheme)) return;
  const pending = inFlight.get(scheme);
  if (pending) return pending;

  const run = (async () => {
    const registrar = await options.resolveRegistrar();
    const handler = await options.createHandler();
    registrar.addProtocol(scheme, handler);
    registrations.set(scheme, { registrar, handler });
  })();
  inFlight.set(scheme, run);
  try {
    await run;
  } finally {
    inFlight.delete(scheme);
  }
}

/** Whether `scheme` is currently registered through this registry. */
export function isMaplibreProtocolRegistered(scheme: string): boolean {
  return registrations.has(scheme);
}

/**
 * Tear down a prior registration. Primarily a test seam so a module-global
 * registration does not leak between cases; also useful if a host wants to
 * fully release a protocol. Best-effort — a registrar without `removeProtocol`
 * just clears the local record.
 */
export function resetMaplibreProtocol(scheme: string): void {
  const registration = registrations.get(scheme);
  if (registration) {
    registration.registrar.removeProtocol?.(scheme);
    registrations.delete(scheme);
  }
  inFlight.delete(scheme);
}

/** Whether a composed MapLibre style references at least one `<scheme>://` source. */
export function styleUsesProtocolScheme(
  style: { sources?: Record<string, unknown> } | null | undefined,
  scheme: string,
): boolean {
  const sources = style?.sources;
  if (!sources) return false;
  const prefix = `${scheme}://`;
  for (const source of Object.values(sources)) {
    if (sourceReferencesScheme(source, prefix)) return true;
  }
  return false;
}

function sourceReferencesScheme(source: unknown, prefix: string): boolean {
  if (!source || typeof source !== "object") return false;
  const url = (source as { url?: unknown }).url;
  if (typeof url === "string" && url.startsWith(prefix)) return true;
  const tiles = (source as { tiles?: unknown }).tiles;
  return Array.isArray(tiles) && tiles.some((tile) => typeof tile === "string" && tile.startsWith(prefix));
}
