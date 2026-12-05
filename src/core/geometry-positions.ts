export type PositionTransform = (position: readonly number[]) => readonly number[];

function mapPositions(input: unknown, transform: PositionTransform): unknown {
  if (!Array.isArray(input)) return input;
  if (input.length >= 2 && input.every((entry) => typeof entry === "number")) return transform(input);
  return input.map((entry) => mapPositions(entry, transform));
}

/**
 * Rebuild a GeoJSON geometry as its `type` plus transformed `coordinates`, or
 * transformed member `geometries` for a GeometryCollection.
 */
export function mapGeometryPositions(geometry: unknown, transform: PositionTransform): unknown {
  if (typeof geometry !== "object" || geometry === null) return geometry;
  const { type, coordinates, geometries } = geometry as {
    readonly type?: unknown;
    readonly coordinates?: unknown;
    readonly geometries?: unknown;
  };
  if (type === "GeometryCollection" && Array.isArray(geometries)) {
    return { type, geometries: geometries.map((member) => mapGeometryPositions(member, transform)) };
  }
  return { type, coordinates: mapPositions(coordinates, transform) };
}
