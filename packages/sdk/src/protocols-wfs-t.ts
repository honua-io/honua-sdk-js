import type { Geometry, Position } from "geojson";
import { indeterminateEdit } from "./edit-receipts.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { escapeHtml } from "./redaction.js";
import type { EditItemResult, EditResult, FeatureEdits } from "./types.js";

const XML_NAME_RE = /^[A-Za-z_][\w.:-]*$/;

function assertXmlName(name: string): string {
  if (!XML_NAME_RE.test(name)) throw new HonuaValidationError(`Invalid XML name "${name}"`);
  return name;
}

function toGml32(g: Geometry, id: string): string {
  const srs = ' srsName="EPSG:4326"';
  const tag = (n: string, b: string, a = "") => `<gml:${n}${a}>${b}</gml:${n}>`;
  const pos = (c: readonly Position[]) => c.map((p) => `${p[0]} ${p[1]}`).join(" ");
  const seq = (n: string, c: readonly Position[], a = "") => tag(n, tag("posList", pos(c)), a);
  const pt = (c: Position, a = "") => tag("Point", tag("pos", `${c[0]} ${c[1]}`), a);
  const poly = (r: readonly (readonly Position[])[], a = "") =>
    tag(
      "Polygon",
      (r.length ? r : [[]]).map((ring, i) => tag(i ? "interior" : "exterior", seq("LinearRing", ring))).join(""),
      a,
    );
  const multi = <T>(tags: readonly [string, string], xs: readonly T[], fn: (x: T) => string) =>
    tag(tags[0], xs.map((x) => tag(tags[1], fn(x))).join(""), srs);

  if (g.type === "Point") return pt(g.coordinates, srs);
  if (g.type === "LineString") return seq("LineString", g.coordinates, srs);
  if (g.type === "Polygon") return poly(g.coordinates, srs);
  if (g.type === "MultiPoint") return multi(["MultiPoint", "pointMember"], g.coordinates, pt);
  if (g.type === "MultiLineString")
    return multi(["MultiCurve", "curveMember"], g.coordinates, (l) => seq("LineString", l));
  if (g.type === "MultiPolygon") return multi(["MultiSurface", "surfaceMember"], g.coordinates, poly);
  throw new HonuaCapabilityNotSupportedError(`wfs-t geometry "${g.type}"`, "wfs", id);
}

export interface WfsTransactionOptions {
  readonly sourceId: string;
  readonly rollbackOnFailure?: boolean;
  readonly namespaceUri?: string;
  readonly geometryProperty?: string;
}

const RESERVED_XML_PREFIXES = new Set(["wfs", "fes", "gml", "xml", "xmlns"]);
const ridFilter = (v: string | number) => `<fes:Filter><fes:ResourceId rid="${escapeHtml(v)}"/></fes:Filter>`;
const wfsProp = (k: string, v: string) =>
  `<wfs:Property><wfs:ValueReference>${escapeHtml(k)}</wfs:ValueReference>${v}</wfs:Property>`;

function serializeWfsInsert(
  f: { readonly properties?: Record<string, unknown> | null; readonly geometry?: Geometry | null },
  ctx: { readonly safeType: string; readonly geomProp: string; readonly sourceId: string },
): string {
  let body = "";
  for (const [k, v] of Object.entries(f.properties ?? {})) {
    if (v !== undefined) {
      const tag = assertXmlName(k);
      body += v === null ? `<${tag}/>` : `<${tag}>${escapeHtml(v)}</${tag}>`;
    }
  }
  if (f.geometry) body += `<${ctx.geomProp}>${toGml32(f.geometry, ctx.sourceId)}</${ctx.geomProp}>`;
  return `<wfs:Insert><${ctx.safeType}>${body}</${ctx.safeType}></wfs:Insert>`;
}

function serializeWfsUpdate(
  f: {
    readonly id?: string | number;
    readonly properties?: Record<string, unknown> | null;
    readonly geometry?: Geometry | null;
  },
  ctx: { readonly typeAttr: string; readonly geomProp: string; readonly sourceId: string },
): string {
  if (f.id === undefined) throw new HonuaValidationError("WFS-T update requires feature.id");
  let body = "";
  for (const [k, v] of Object.entries(f.properties ?? {})) {
    if (v !== undefined) body += wfsProp(k, v === null ? "" : `<wfs:Value>${escapeHtml(v)}</wfs:Value>`);
  }
  if (f.geometry) body += wfsProp(ctx.geomProp, `<wfs:Value>${toGml32(f.geometry, ctx.sourceId)}</wfs:Value>`);
  return `<wfs:Update${ctx.typeAttr}>${body}${ridFilter(f.id)}</wfs:Update>`;
}

export function serializeWfsTransaction<P extends Record<string, unknown>>(
  typeName: string,
  edits: FeatureEdits<P>,
  options: WfsTransactionOptions,
): string {
  const safeType = assertXmlName(typeName);
  const geomProp = assertXmlName(options.geometryProperty ?? "geometry");
  const colonIdx = safeType.indexOf(":");
  const prefix = colonIdx > 0 ? safeType.slice(0, colonIdx) : undefined;
  const extraNs =
    prefix && !RESERVED_XML_PREFIXES.has(prefix)
      ? ` xmlns:${prefix}="${escapeHtml(options.namespaceUri ?? "http://honua.io/wfs")}"`
      : "";
  const typeAttr = ` typeName="${escapeHtml(safeType)}"`;
  const rollback = options.rollbackOnFailure ?? true;
  const ops = [
    ...(edits.adds ?? []).map((f) => serializeWfsInsert(f, { safeType, geomProp, sourceId: options.sourceId })),
    ...(edits.updates ?? []).map((f) => serializeWfsUpdate(f, { typeAttr, geomProp, sourceId: options.sourceId })),
    ...(edits.deletes ?? []).map((d) => `<wfs:Delete${typeAttr}>${ridFilter(d)}</wfs:Delete>`),
  ];
  const ns = "http://www.opengis.net/";
  return `<wfs:Transaction service="WFS" version="2.0.0" releaseAction="${rollback ? "ALL" : "SOME"}" xmlns:wfs="${ns}wfs/2.0" xmlns:fes="${ns}fes/2.0" xmlns:gml="${ns}gml/3.2"${extraNs}>${ops.join("")}</wfs:Transaction>`;
}

export function parseWfsTransactionResponse<P extends Record<string, unknown>>(
  xml: string,
  edits: FeatureEdits<P>,
  options: { readonly rollbackOnFailure?: boolean } = {},
): EditResult {
  const rollbackOnFailure = options.rollbackOnFailure ?? true;
  const rx = (t: string) => xml.match(new RegExp(`<(?:[\\w-]+:)?${t}[^>]*>([\\s\\S]*?)</`, "i"))?.[1]?.trim();
  const exc = rx("ExceptionText");
  if (exc !== undefined) throw new HonuaValidationError(exc || "WFS-T failed");
  const counts = ["Inserted", "Updated", "Deleted"].map((t) => rx(`total${t}`));
  const expected = [edits.adds?.length, edits.updates?.length, edits.deletes?.length];
  for (const [i, count] of counts.entries()) {
    const submitted = expected[i] ?? 0;
    if (count === undefined && !submitted) continue;
    if (!count || !/^\d+$/.test(count) || Number(count) > submitted) indeterminateEdit();
    // Summary counts cannot identify which rows were committed in a partial operation.
    if (!rollbackOnFailure && Number(count) > 0 && Number(count) < submitted) indeterminateEdit();
  }
  const rids = [...xml.matchAll(/ResourceId\b[^>]*\brid=["']([^"']+)["']/gi)].map((m) => m[1]);
  const items = (n: number, exp: number, getId: (i: number) => string | number | undefined): EditItemResult[] =>
    Array.from({ length: Math.max(n, exp) }, (_, i) => {
      const itemId = getId(i);
      return { ...(itemId !== undefined ? { id: itemId } : {}), success: i < n };
    });

  const adds = items(Number(counts[0] ?? 0), edits.adds?.length ?? 0, (i) => rids[i] ?? edits.adds?.[i]?.id);
  const updates = items(Number(counts[1] ?? 0), edits.updates?.length ?? 0, (i) => edits.updates?.[i]?.id);
  const deletes = items(Number(counts[2] ?? 0), edits.deletes?.length ?? 0, (i) => edits.deletes?.[i]);
  const failed = [...adds, ...updates, ...deletes].some((r) => !r.success);
  return { rollbackOnFailure, committed: !failed || !rollbackOnFailure, adds, updates, deletes };
}
