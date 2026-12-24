import type { BBox, Geometry, GeometryCollection } from "geojson";
import { flatBBox, reachesOver180, turnGeometry } from "../bbox-geometry.js";
import { computeGeometryBBox } from "../filter.js";
import { clipGeometry } from "../geometry/clip.js";
import type { HonuaQuery } from "../types.js";

/** The same area with its longitudes between -180 and 180. Its west side is then east of its east side over 180°. */
function boxOnGlobe(bbox: BBox): BBox {
  if (!reachesOver180(bbox)) return bbox;
  const [west, , east] = flatBBox(bbox);
  const sides = [...bbox] as BBox;
  const isWholeWorld = east - west >= 360;
  sides[0] = isWholeWorld ? -180 : west < -180 ? west + 360 : west >= 180 ? west - 360 : west;
  sides[bbox.length / 2] = isWholeWorld ? 180 : east > 180 ? east - 360 : east <= -180 ? east + 360 : east;
  return sides;
}

function joinShapes(parts: readonly Geometry[]): Geometry {
  if (parts.length === 1) return parts[0];
  const flat = parts.flatMap((part) => (part.type === "GeometryCollection" ? part.geometries : part));
  const kind = ["Point", "LineString", "Polygon"].find((one) => flat.every(({ type }) => type.endsWith(one)));
  if (!kind) return { type: "GeometryCollection", geometries: flat };
  const coordinates = flat.flatMap((part): unknown[] => {
    const own = (part as Exclude<Geometry, GeometryCollection>).coordinates;
    return part.type === kind ? [own] : own;
  });
  return { type: `Multi${kind}`, coordinates } as Geometry;
}

/** The same shape with its longitudes between -180 and 180, cut where it passes one of them. */
export function shapeOnGlobe(shape: Geometry): Geometry {
  const box = computeGeometryBBox(shape);
  if (!box || !reachesOver180(box)) return shape;
  const east = clipGeometry(shape, 180, "right");
  const others = clipGeometry(shape, 180, "left");
  const west = others && clipGeometry(others, -180, "left");
  const middle = others && clipGeometry(others, -180, "right");
  return joinShapes(
    [west && turnGeometry(west, 360), middle, east && turnGeometry(east, -360)].filter((part) => part !== null),
  );
}

/** The query as every server can read it: few take a longitude beyond 180°, and some leave out what lies there. */
export function onGlobe(query: HonuaQuery): HonuaQuery {
  const { bbox, intersects, within, contains } = query;
  return {
    ...query,
    ...(bbox && { bbox: boxOnGlobe(bbox) }),
    ...(intersects && { intersects: shapeOnGlobe(intersects) }),
    ...(within && { within: shapeOnGlobe(within) }),
    ...(contains && { contains: shapeOnGlobe(contains) }),
  };
}
