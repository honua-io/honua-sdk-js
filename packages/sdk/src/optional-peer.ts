import { HonuaCapabilityNotSupportedError } from "./errors.js";

const missing = () => null;

/** Bundlers find a library by its literal name, and leave one out that is not installed when the import has a catch. */
const LIBRARIES = {
  "@deck.gl/aggregation-layers": () => import("@deck.gl/aggregation-layers").catch(missing),
  "@deck.gl/geo-layers": () => import("@deck.gl/geo-layers").catch(missing),
  "@deck.gl/layers": () => import("@deck.gl/layers").catch(missing),
  "@deck.gl/mapbox": () => import("@deck.gl/mapbox").catch(missing),
  "@turf/turf": () => import("@turf/turf").catch(missing),
  flatgeobuf: () => import("flatgeobuf/generic").catch(missing),
  geotiff: () => import("geotiff").catch(missing),
  hyparquet: () => import("hyparquet").catch(missing),
  "maplibre-gl": () => import("maplibre-gl").catch(missing),
  pmtiles: () => import("pmtiles").catch(missing),
  proj4: () => import("proj4").catch(missing),
};

export type OptionalLibrary = keyof typeof LIBRARIES;

/** The library, or null when the application did not install it. */
export const findLibrary = async <Library>(name: OptionalLibrary): Promise<Library | null> =>
  (await LIBRARIES[name]()) as Library | null;

export interface LibraryUse {
  /** The library as the caller passed it in. */
  readonly driver?: unknown;
  /** The function that the library is needed for. */
  readonly member?: string;
  readonly protocol: string;
  readonly id?: string;
}

/** The library that the caller passed in, or else the installed one. */
export async function loadLibrary<Library>(
  name: OptionalLibrary,
  { driver, member, protocol, id }: LibraryUse,
): Promise<Library> {
  const library = (driver === undefined ? await findLibrary(name) : driver) as Library | null;
  if (library && (!member || typeof library[member as keyof Library] === "function")) return library;
  const error = new HonuaCapabilityNotSupportedError(name, protocol, id);
  error.message =
    driver === undefined
      ? `The package "${name}" could not be loaded. Install it with "npm install ${name}".`
      : `The \`driver\` that was passed in is not the package "${name}"${member ? `: it has no "${member}"` : ""}.`;
  throw error;
}
