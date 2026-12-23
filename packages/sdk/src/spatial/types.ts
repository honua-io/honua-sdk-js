import type {
  BBox,
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from "geojson";

export type SpatialFeatureInput = readonly Feature[] | FeatureCollection | readonly Geometry[];
export type PointInput = Position | Point | Feature<Point>;
export type PolygonInput = Polygon | MultiPolygon | Feature<Polygon | MultiPolygon>;
export type LineInput = LineString | MultiLineString | Feature<LineString | MultiLineString>;

export interface NearestPointResult<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly feature: Feature<Geometry, P>;
  readonly index: number;
  readonly distanceMeters: number;
}

export interface SpatialJoinAggregation {
  readonly field: string;
  readonly stat: "sum" | "avg" | "min" | "max";
  readonly as?: string;
}

export interface SpatialJoinLocalOptions {
  readonly predicate?: "intersects" | "within" | "nearest";
  readonly maxDistanceMeters?: number;
  readonly countField?: string;
  readonly aggregations?: readonly SpatialJoinAggregation[];
}

export interface SpatialBufferOptions {
  readonly radiusMeters: number;
  /** The number of corners of a full circle. */
  readonly steps?: number;
}

export interface SpatialSimplifyOptions {
  readonly tolerance: number;
  readonly highQuality?: boolean;
}

export interface SpatialDissolveOptions {
  readonly propertyName?: string;
}

export interface SpatialVoronoiOptions {
  readonly bbox?: BBox;
}

/**
 * Lightweight structural contract matching `@turf/turf` (v6 or v7) or a modular `@turf/*` kit.
 */
export interface TurfModuleLike {
  readonly buffer?: (
    geojson: any,
    radius: number,
    options?: { readonly units?: string; readonly steps?: number },
  ) => any;
  readonly union?: (...args: any[]) => any;
  readonly intersect?: (...args: any[]) => any;
  readonly difference?: (...args: any[]) => any;
  readonly dissolve?: (
    featureCollection: FeatureCollection<Polygon>,
    options?: SpatialDissolveOptions,
  ) => FeatureCollection<Polygon>;
  readonly voronoi?: (points: FeatureCollection<Point>, options?: SpatialVoronoiOptions) => FeatureCollection<Polygon>;
  readonly simplify?: (
    geojson: any,
    options?: { readonly tolerance?: number; readonly highQuality?: boolean; readonly mutate?: boolean },
  ) => any;
  readonly convex?: (geojson: any, options?: { readonly concavity?: number }) => Feature<Polygon> | null;
  readonly nearestPointOnLine?: (
    lines: any,
    pt: any,
    options?: { readonly units?: string },
  ) => Feature<Point, Record<string, unknown>>;
  readonly pointsWithinPolygon?: (points: any, polygons: any) => FeatureCollection<Point>;
  readonly booleanOverlap?: (feature1: any, feature2: any) => boolean;
  readonly booleanWithin?: (feature1: any, feature2: any) => boolean;
  readonly booleanContains?: (feature1: any, feature2: any) => boolean;
  readonly area?: (geojson: any) => number;
  readonly length?: (geojson: any, options?: { readonly units?: string }) => number;
}

export interface CreateSpatialEngineOptions {
  readonly turf?: TurfModuleLike;
}

export interface LoadTurfSpatialEngineOptions extends CreateSpatialEngineOptions {
  /** If true, fall back to the built-in zero-dependency engine when `@turf/turf` is not installed. */
  readonly fallback?: boolean;
}

export interface SpatialEngine {
  /** Every place within a distance. A geometry other than a point needs Turf. */
  buffer(input: Geometry | Feature, options: SpatialBufferOptions): Feature<Polygon | MultiPolygon>;
  union(
    features: readonly PolygonInput[] | FeatureCollection<Polygon | MultiPolygon>,
  ): Feature<Polygon | MultiPolygon> | null;
  intersection(a: PolygonInput, b: PolygonInput): Feature<Polygon | MultiPolygon> | null;
  difference(a: PolygonInput, b: PolygonInput): Feature<Polygon | MultiPolygon> | null;
  dissolve(
    features: readonly (Feature<Polygon> | Polygon)[] | FeatureCollection<Polygon>,
    options?: SpatialDissolveOptions,
  ): FeatureCollection<Polygon>;
  voronoi(
    points: readonly (Feature<Point> | Point)[] | FeatureCollection<Point>,
    options?: SpatialVoronoiOptions,
  ): FeatureCollection<Polygon>;
  nearestPointOnLine(line: LineInput, point: PointInput): Feature<Point, Record<string, unknown>>;
  simplify<G extends Geometry>(geometry: G, options: SpatialSimplifyOptions): G;
  convexHull(input: SpatialFeatureInput): Polygon | null;
  pointsWithinPolygon<P extends Record<string, unknown> = Record<string, unknown>>(
    points: readonly Feature<Point, P>[] | FeatureCollection<Point, P>,
    mask: PolygonInput,
  ): Feature<Point, P>[];
  spatialJoin<P extends Record<string, unknown> = Record<string, unknown>>(
    targets: readonly Feature<Geometry, P>[] | FeatureCollection<Geometry, P>,
    joinFeatures: readonly Feature[] | FeatureCollection,
    options?: SpatialJoinLocalOptions,
  ): Feature<Geometry, P & Record<string, unknown>>[];
  lineLengthMeters(geometry: Geometry | null | undefined): number;
  nearestPoint<P extends Record<string, unknown> = Record<string, unknown>>(
    target: PointInput,
    candidates: readonly Feature<Geometry, P>[] | FeatureCollection<Geometry, P>,
  ): NearestPointResult<P> | null;
}
