import type { MessageInitShape } from "@bufbuild/protobuf";
import { SpatialRelationship } from "@honua/geospatial-grpc/geospatial/v1/common_pb.js";
import type { GeometrySchema, SpatialFilterSchema } from "@honua/geospatial-grpc/geospatial/v1/spatial_types_pb.js";
import type { Geometry, Position } from "geojson";
import { bboxToGeometry } from "../bbox-geometry.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import type { HonuaQuery } from "../types.js";

const point = ([x, y, z]: Position) => (z === undefined ? { x, y } : { x, y, z });
const path = (positions: readonly Position[]) => ({ coords: positions.map(point) });

export function wireShape(
  geometry: Geometry,
  id: string,
): NonNullable<MessageInitShape<typeof GeometrySchema>["shape"]> {
  switch (geometry.type) {
    case "Point":
      return { case: "point", value: point(geometry.coordinates) };
    case "MultiPoint":
      return { case: "multiPoint", value: { points: geometry.coordinates.map(point) } };
    case "LineString":
      return { case: "polyline", value: { paths: [path(geometry.coordinates)] } };
    case "MultiLineString":
      return { case: "polyline", value: { paths: geometry.coordinates.map(path) } };
    case "Polygon":
      return { case: "polygon", value: { rings: geometry.coordinates.map(path) } };
    case "MultiPolygon":
      return {
        case: "multiPolygon",
        value: { polygons: geometry.coordinates.map((rings) => ({ rings: rings.map(path) })) },
      };
    default:
      throw new HonuaCapabilityNotSupportedError(`geometry "${geometry.type}"`, "grpc", id);
  }
}

/** The service evaluates one relation, from the filter shape to each feature. */
export function spatialFilter(
  { bbox, intersects, within, contains }: HonuaQuery,
  id: string,
): MessageInitShape<typeof SpatialFilterSchema> | undefined {
  const conditions = [
    { shape: intersects, spatialRelationship: SpatialRelationship.INTERSECTS },
    { shape: within, spatialRelationship: SpatialRelationship.CONTAINS },
    { shape: contains, spatialRelationship: SpatialRelationship.WITHIN },
    { shape: bbox && bboxToGeometry(bbox), spatialRelationship: SpatialRelationship.INTERSECTS },
  ].filter(({ shape }) => shape);
  if (conditions.length > 1) throw new HonuaCapabilityNotSupportedError("multiple spatial predicates", "grpc", id);
  const [condition] = conditions;
  if (!condition?.shape) return undefined;
  const { shape, spatialRelationship } = condition;
  return { geometry: { shape: wireShape(shape, id) }, spatialRelationship, spatialReference: { wkid: 4326 } };
}
