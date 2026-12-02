export type WktPosition = readonly [number, number] | readonly [number, number, number];

export type WktGeoJsonGeometry =
  | { readonly type: "Point"; readonly coordinates: WktPosition }
  | { readonly type: "LineString"; readonly coordinates: readonly WktPosition[] }
  | { readonly type: "Polygon"; readonly coordinates: readonly (readonly WktPosition[])[] }
  | { readonly type: "MultiPoint"; readonly coordinates: readonly WktPosition[] }
  | { readonly type: "MultiLineString"; readonly coordinates: readonly (readonly WktPosition[])[] }
  | { readonly type: "MultiPolygon"; readonly coordinates: readonly (readonly (readonly WktPosition[])[])[] }
  | { readonly type: "GeometryCollection"; readonly geometries: readonly WktGeoJsonGeometry[] };

export interface ParsedWktResult {
  readonly geometry: WktGeoJsonGeometry | null;
  readonly srid?: number;
}

const SRID_PREFIX = /^SRID\s*=\s*(-?\d+)\s*;\s*/i;
const TOKEN_PATTERN = /\s*([(),]|[A-Za-z]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y;

/** Parse a WKT or EWKT string into a GeoJSON geometry (and optional SRID). */
export function parseWktGeometry(input: string): ParsedWktResult {
  let text = input.trim();
  if (!text) return { geometry: null };
  let srid: number | undefined;
  const sridMatch = SRID_PREFIX.exec(text);
  if (sridMatch) {
    srid = Number.parseInt(sridMatch[1], 10);
    text = text.slice(sridMatch[0].length).trim();
  }
  const parser = new WktParser(tokenizeWkt(text));
  const geometry = parser.parseGeometry();
  parser.expectEnd();
  return srid !== undefined ? { geometry, srid } : { geometry };
}

/** Serialize a GeoJSON geometry into a WKT (or EWKT when `srid` is provided) string. */
export function formatWktGeometry(
  geometry: WktGeoJsonGeometry | null,
  options: { readonly srid?: number } = {},
): string {
  if (!geometry) return "";
  const body = formatGeometryBody(geometry);
  if (options.srid !== undefined && Number.isInteger(options.srid)) {
    return `SRID=${options.srid};${body}`;
  }
  return body;
}

function formatGeometryBody(geometry: WktGeoJsonGeometry): string {
  switch (geometry.type) {
    case "Point":
      return `POINT (${formatPosition(geometry.coordinates)})`;
    case "LineString":
      return formatSequence("LINESTRING", geometry.coordinates);
    case "MultiPoint":
      return formatSequence("MULTIPOINT", geometry.coordinates);
    case "Polygon":
      return formatRings("POLYGON", geometry.coordinates);
    case "MultiLineString":
      return formatRings("MULTILINESTRING", geometry.coordinates);
    case "MultiPolygon":
      return formatMultiPolygon(geometry.coordinates);
    case "GeometryCollection":
      return geometry.geometries.length === 0
        ? "GEOMETRYCOLLECTION EMPTY"
        : `GEOMETRYCOLLECTION (${geometry.geometries.map(formatGeometryBody).join(", ")})`;
  }
}

function formatPosition(pos: WktPosition): string {
  return pos.length >= 3 && pos[2] !== undefined ? `${pos[0]} ${pos[1]} ${pos[2]}` : `${pos[0]} ${pos[1]}`;
}

function formatSequence(keyword: string, positions: readonly WktPosition[]): string {
  if (positions.length === 0) return `${keyword} EMPTY`;
  return `${keyword} (${positions.map(formatPosition).join(", ")})`;
}

function formatRings(keyword: string, rings: readonly (readonly WktPosition[])[]): string {
  if (rings.length === 0) return `${keyword} EMPTY`;
  return `${keyword} (${rings.map((ring) => `(${ring.map(formatPosition).join(", ")})`).join(", ")})`;
}

function formatMultiPolygon(polygons: readonly (readonly (readonly WktPosition[])[])[]): string {
  if (polygons.length === 0) return "MULTIPOLYGON EMPTY";
  const body = polygons
    .map((poly) => `(${poly.map((ring) => `(${ring.map(formatPosition).join(", ")})`).join(", ")})`)
    .join(", ");
  return `MULTIPOLYGON (${body})`;
}

function tokenizeWkt(text: string): string[] {
  const tokens: string[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  while (TOKEN_PATTERN.lastIndex < text.length) {
    const start = TOKEN_PATTERN.lastIndex;
    const match = TOKEN_PATTERN.exec(text);
    if (!match && text.slice(start).trim() === "") break;
    if (!match) throw new SyntaxError(`Unexpected token in WKT near "${text.slice(start, start + 24)}".`);
    tokens.push(match[1]);
  }
  return tokens;
}

type WktDimension = "XY" | "Z" | "M" | "ZM";

class WktParser {
  private index = 0;

  public constructor(private readonly tokens: readonly string[]) {}

  public expectEnd(): void {
    if (this.index < this.tokens.length) {
      throw new SyntaxError(`Unexpected trailing WKT token "${this.tokens[this.index]}".`);
    }
  }

  public parseGeometry(): WktGeoJsonGeometry | null {
    const keyword = this.nextWord().toUpperCase();
    const dim = this.consumeDimensionModifier();
    if (this.peek()?.toUpperCase() === "EMPTY") {
      this.index++;
      return emptyGeometryFor(keyword);
    }
    switch (keyword) {
      case "POINT":
        return this.parsePoint(dim);
      case "LINESTRING":
        return { type: "LineString", coordinates: this.parseCoordinateList(dim) };
      case "POLYGON":
        return { type: "Polygon", coordinates: this.parseRingList(dim) };
      case "MULTIPOINT":
        return { type: "MultiPoint", coordinates: this.parseMultiPoint(dim) };
      case "MULTILINESTRING":
        return { type: "MultiLineString", coordinates: this.parseRingList(dim) };
      case "MULTIPOLYGON":
        return { type: "MultiPolygon", coordinates: this.parseMultiPolygon(dim) };
      case "GEOMETRYCOLLECTION":
        return { type: "GeometryCollection", geometries: this.parseGeometryCollection() };
      default:
        throw new SyntaxError(`Unsupported WKT geometry type "${keyword}".`);
    }
  }

  private parsePoint(dim: WktDimension): WktGeoJsonGeometry {
    this.expect("(");
    const coord = this.parseCoordinate(dim);
    this.expect(")");
    return { type: "Point", coordinates: coord };
  }

  private parseMultiPoint(dim: WktDimension): WktPosition[] {
    this.expect("(");
    const coords: WktPosition[] = [];
    do {
      if (this.peek() === "(") {
        this.index++;
        coords.push(this.parseCoordinate(dim));
        this.expect(")");
      } else {
        coords.push(this.parseCoordinate(dim));
      }
    } while (this.consumeIf(","));
    this.expect(")");
    return coords;
  }

  private parseCoordinateList(dim: WktDimension): WktPosition[] {
    this.expect("(");
    const coords: WktPosition[] = [];
    do {
      coords.push(this.parseCoordinate(dim));
    } while (this.consumeIf(","));
    this.expect(")");
    return coords;
  }

  private parseRingList(dim: WktDimension): WktPosition[][] {
    this.expect("(");
    const rings: WktPosition[][] = [];
    do {
      rings.push(this.parseCoordinateList(dim));
    } while (this.consumeIf(","));
    this.expect(")");
    return rings;
  }

  private parseMultiPolygon(dim: WktDimension): WktPosition[][][] {
    this.expect("(");
    const polygons: WktPosition[][][] = [];
    do {
      polygons.push(this.parseRingList(dim));
    } while (this.consumeIf(","));
    this.expect(")");
    return polygons;
  }

  private parseGeometryCollection(): WktGeoJsonGeometry[] {
    this.expect("(");
    const geometries: WktGeoJsonGeometry[] = [];
    do {
      const child = this.parseGeometry();
      if (child) geometries.push(child);
    } while (this.consumeIf(","));
    this.expect(")");
    return geometries;
  }

  private parseCoordinate(dim: WktDimension): WktPosition {
    const x = this.nextNumber();
    const y = this.nextNumber();
    if (dim === "M") {
      this.tryNumber(); // Discard measure ordinate so it is never treated as Z elevation.
      return [x, y];
    }
    const z = this.tryNumber();
    this.tryNumber(); // Discard optional M ordinate in ZM or 4D coordinates.
    return z !== undefined ? [x, y, z] : [x, y];
  }

  private consumeDimensionModifier(): WktDimension {
    const next = this.peek()?.toUpperCase();
    if (next === "Z" || next === "M" || next === "ZM") {
      this.index++;
      return next;
    }
    return "XY";
  }

  private peek(): string | undefined {
    return this.tokens[this.index];
  }

  private consumeIf(expected: string): boolean {
    if (this.tokens[this.index] !== expected) return false;
    this.index++;
    return true;
  }

  private expect(expected: string): void {
    const actual = this.tokens[this.index];
    if (actual !== expected) {
      throw new SyntaxError(`Expected "${expected}" in WKT, got "${actual ?? "EOF"}".`);
    }
    this.index++;
  }

  private nextWord(): string {
    const token = this.tokens[this.index++];
    if (!token || !/^[A-Za-z]+$/.test(token)) {
      throw new SyntaxError(`Expected WKT keyword, got "${token ?? "EOF"}".`);
    }
    return token;
  }

  private nextNumber(): number {
    const value = this.tryNumber();
    if (value === undefined) {
      throw new SyntaxError(`Expected numeric coordinate in WKT, got "${this.tokens[this.index] ?? "EOF"}".`);
    }
    return value;
  }

  private tryNumber(): number | undefined {
    const token = this.tokens[this.index];
    if (token === undefined || token === "(" || token === ")" || token === ",") return undefined;
    const parsed = Number(token);
    if (!Number.isFinite(parsed)) return undefined;
    this.index++;
    return parsed;
  }
}

function emptyGeometryFor(keyword: string): WktGeoJsonGeometry | null {
  switch (keyword) {
    case "POINT":
      return null;
    case "LINESTRING":
      return { type: "LineString", coordinates: [] };
    case "POLYGON":
      return { type: "Polygon", coordinates: [] };
    case "MULTIPOINT":
      return { type: "MultiPoint", coordinates: [] };
    case "MULTILINESTRING":
      return { type: "MultiLineString", coordinates: [] };
    case "MULTIPOLYGON":
      return { type: "MultiPolygon", coordinates: [] };
    case "GEOMETRYCOLLECTION":
      return { type: "GeometryCollection", geometries: [] };
    default:
      throw new SyntaxError(`Unsupported WKT geometry type "${keyword}".`);
  }
}
