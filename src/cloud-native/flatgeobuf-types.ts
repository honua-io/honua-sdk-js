export const FLATGEOBUF_MAGIC_LENGTH = 8;
export const FLATGEOBUF_DEFAULT_INDEX_NODE_SIZE = 16;
export const FLATGEOBUF_RTREE_NODE_BYTES = 40;

export const FLATGEOBUF_GEOMETRY_TYPES = [
  "Unknown",
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
  "GeometryCollection",
] as const;

export type FlatGeobufGeometryType = (typeof FLATGEOBUF_GEOMETRY_TYPES)[number];

export const FLATGEOBUF_COLUMN_TYPES = [
  "Byte",
  "UByte",
  "Bool",
  "Short",
  "UShort",
  "Int",
  "UInt",
  "Long",
  "ULong",
  "Float",
  "Double",
  "String",
  "Json",
  "DateTime",
  "Binary",
] as const;

export type FlatGeobufColumnType = (typeof FLATGEOBUF_COLUMN_TYPES)[number];

export interface FlatGeobufColumn {
  readonly name: string;
  readonly type: FlatGeobufColumnType;
  readonly title?: string;
  readonly description?: string;
  readonly width: number;
  readonly precision: number;
  readonly scale: number;
  readonly nullable: boolean;
  readonly unique: boolean;
  readonly primaryKey: boolean;
  readonly metadata?: string;
}

export interface FlatGeobufCrs {
  readonly org?: string;
  readonly code: number;
  readonly name?: string;
  readonly description?: string;
  readonly wkt?: string;
  readonly codeString?: string;
}

export interface FlatGeobufHeader {
  readonly name?: string;
  readonly envelope?: readonly [number, number, number, number];
  readonly geometryType: FlatGeobufGeometryType;
  readonly hasZ: boolean;
  readonly hasM: boolean;
  readonly hasT: boolean;
  readonly hasTm: boolean;
  readonly columns: readonly FlatGeobufColumn[];
  readonly featuresCount: number;
  readonly indexNodeSize: number;
  readonly crs?: FlatGeobufCrs;
  readonly title?: string;
  readonly description?: string;
  readonly metadata?: string;
}

export type FlatGeobufPosition = readonly [number, number] | readonly [number, number, number];

export type FlatGeobufGeoJsonGeometry =
  | { readonly type: "Point"; readonly coordinates: FlatGeobufPosition }
  | { readonly type: "LineString"; readonly coordinates: readonly FlatGeobufPosition[] }
  | { readonly type: "Polygon"; readonly coordinates: readonly (readonly FlatGeobufPosition[])[] }
  | { readonly type: "MultiPoint"; readonly coordinates: readonly FlatGeobufPosition[] }
  | { readonly type: "MultiLineString"; readonly coordinates: readonly (readonly FlatGeobufPosition[])[] }
  | { readonly type: "MultiPolygon"; readonly coordinates: readonly (readonly (readonly FlatGeobufPosition[])[])[] }
  | { readonly type: "GeometryCollection"; readonly geometries: readonly FlatGeobufGeoJsonGeometry[] };

export interface FlatGeobufGeoJsonFeature {
  readonly type: "Feature";
  readonly geometry: FlatGeobufGeoJsonGeometry | null;
  readonly properties: Readonly<Record<string, unknown>>;
}
