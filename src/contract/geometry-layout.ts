export type GeoServicesCoordinateLayout = "xy" | "xyz" | "xym" | "xyzm" | "unknown";

/** Map GeoServices layer `hasZ`/`hasM` flags to a canonical coordinate layout. */
export function geoServicesCoordinateLayout(metadata: {
  readonly hasZ?: boolean;
  readonly hasM?: boolean;
}): GeoServicesCoordinateLayout {
  if (metadata.hasZ === true && metadata.hasM === true) return "xyzm";
  if (metadata.hasZ === true) return "xyz";
  if (metadata.hasM === true) return "xym";
  if (metadata.hasZ === false && metadata.hasM === false) return "xy";
  return "unknown";
}
