import type { Geometry, Position } from "geojson";
import { SaxesParser } from "saxes";
import { indeterminateEdit } from "./edit-receipts.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { heightAndMeasure } from "./geometry-dimension.js";
import { escapeHtml } from "./redaction.js";
import type { EditItemResult, EditResult, FeatureEdits } from "./types.js";

const XML_NAME_RE = /^[A-Za-z_][\w.:-]*$/;

function assertXmlName(name: string): string {
  if (!XML_NAME_RE.test(name)) throw new HonuaValidationError(`Invalid XML name "${name}"`);
  return name;
}

function toGml32(g: Geometry, id: string): string {
  // WFS 2.0 orders the axes the way EPSG:4326 defines them: latitude first.
  const srs = ' srsName="urn:ogc:def:crs:EPSG::4326"';
  const { hasZ, hasM } = heightAndMeasure(g);
  if (hasM) throw new HonuaCapabilityNotSupportedError("wfs-t measure (M) values", "wfs", id);
  const dimension = hasZ ? ' srsDimension="3"' : "";
  const latLon = ([lon, lat, ...height]: Position) => [lat, lon, ...height].join(" ");
  const tag = (n: string, b: string, a = "") => `<gml:${n}${a}>${b}</gml:${n}>`;
  const pos = (c: readonly Position[]) => c.map(latLon).join(" ");
  const seq = (n: string, c: readonly Position[], a = "") => tag(n, tag("posList", pos(c), dimension), a);
  const pt = (c: Position, a = "") => tag("Point", tag("pos", latLon(c), dimension), a);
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
  const ops = [
    ...(edits.adds ?? []).map((f) => serializeWfsInsert(f, { safeType, geomProp, sourceId: options.sourceId })),
    ...(edits.updates ?? []).map((f) => serializeWfsUpdate(f, { typeAttr, geomProp, sourceId: options.sourceId })),
    ...(edits.deletes ?? []).map((d) => `<wfs:Delete${typeAttr}>${ridFilter(d)}</wfs:Delete>`),
  ];
  const ns = "http://www.opengis.net/";
  return `<wfs:Transaction service="WFS" version="2.0.0" xmlns:wfs="${ns}wfs/2.0" xmlns:fes="${ns}fes/2.0" xmlns:gml="${ns}gml/3.2"${extraNs}>${ops.join("")}</wfs:Transaction>`;
}

interface ReceiptElement {
  name: string;
  uri: string;
  rid?: string;
  text: string;
  children: ReceiptElement[];
}

function parseReceiptDocument(xml: string): ReceiptElement {
  const stack: ReceiptElement[] = [];
  let root: ReceiptElement | undefined;
  const appendText = (text: string) => {
    const current = stack.at(-1);
    if (current) current.text += text;
  };
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", indeterminateEdit);
  parser.on("error", indeterminateEdit);
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("opentag", ({ local, uri, attributes }) => {
    const node: ReceiptElement = { name: local, uri, rid: attributes.rid?.value, text: "", children: [] };
    stack.at(-1)?.children.push(node);
    stack.push(node);
    root ??= node;
  });
  parser.on("closetag", () => stack.pop());
  parser.write(xml).close();
  return root ?? indeterminateEdit();
}

function uniqueChildren(parent: ReceiptElement, names: string[]) {
  if (parent.text.trim()) indeterminateEdit();
  const children = new Map<string, ReceiptElement>();
  for (const child of parent.children) {
    if (child.uri !== parent.uri || !names.includes(child.name) || children.has(child.name)) indeterminateEdit();
    children.set(child.name, child);
  }
  return children;
}

function rejectExceptionReport(root: ReceiptElement): never {
  if (root.text.trim() || !root.children.length) indeterminateEdit();
  for (const exception of root.children) {
    if (exception.name !== "Exception" || exception.uri !== root.uri || exception.text.trim()) indeterminateEdit();
    for (const message of exception.children) {
      if (message.name !== "ExceptionText" || message.uri !== root.uri || message.children.length) indeterminateEdit();
    }
  }
  throw new HonuaValidationError(root.children[0].children[0]?.text.trim() || "WFS-T failed");
}

function transactionParts(root: ReceiptElement) {
  if (root.name === "ExceptionReport" && (!root.uri || root.uri.startsWith("http://www.opengis.net/ows/"))) {
    rejectExceptionReport(root);
  }
  if (root.name !== "TransactionResponse" || (root.uri && root.uri !== "http://www.opengis.net/wfs/2.0")) {
    indeterminateEdit();
  }
  const parts = uniqueChildren(root, ["TransactionSummary", "InsertResults"]);
  const summary = parts.get("TransactionSummary") ?? indeterminateEdit();
  const totals = uniqueChildren(summary, ["totalInserted", "totalUpdated", "totalDeleted", "totalReplaced"]);
  return { totals, inserts: parts.get("InsertResults") };
}

function confirmedCount(total: ReceiptElement | undefined, submitted = 0): number {
  if (!total && !submitted) return 0;
  if (!total || total.children.length || !/^\d+$/.test(total.text.trim())) indeterminateEdit();
  // A count alone cannot identify the accepted subset, even if rollback was requested.
  const count = Number(total.text);
  if (count !== 0 && count !== submitted) indeterminateEdit();
  return count;
}

function insertedIds(inserts: ReceiptElement | undefined, count: number): string[] {
  if (!inserts) return [];
  if (inserts.text.trim() || inserts.children.length !== count) indeterminateEdit();
  const ids = inserts.children.map((feature) => {
    if (
      feature.name !== "Feature" ||
      feature.uri !== inserts.uri ||
      feature.text.trim() ||
      feature.children.length !== 1
    ) {
      indeterminateEdit();
    }
    const [id] = feature.children;
    if (
      id.name !== "ResourceId" ||
      (id.uri && id.uri !== "http://www.opengis.net/fes/2.0") ||
      id.text.trim() ||
      id.children.length ||
      !id.rid?.trim()
    )
      indeterminateEdit();
    return id.rid;
  });
  if (new Set(ids).size !== ids.length) indeterminateEdit();
  return ids;
}

function editItem(id: string | number | undefined, count: number): EditItemResult {
  return { ...(id !== undefined ? { id } : {}), success: count > 0 };
}

export function parseWfsTransactionResponse<P extends Record<string, unknown>>(
  xml: string,
  edits: FeatureEdits<P>,
  options: { readonly rollbackOnFailure?: boolean } = {},
): EditResult {
  const rollbackOnFailure = options.rollbackOnFailure ?? true;
  const { totals, inserts } = transactionParts(parseReceiptDocument(xml));
  const inserted = confirmedCount(totals.get("totalInserted"), edits.adds?.length);
  const updated = confirmedCount(totals.get("totalUpdated"), edits.updates?.length);
  const deleted = confirmedCount(totals.get("totalDeleted"), edits.deletes?.length);
  confirmedCount(totals.get("totalReplaced"));
  const ids = insertedIds(inserts, inserted);
  const adds = (edits.adds ?? []).map((row, i) => editItem(ids[i] ?? row.id, inserted));
  const updates = (edits.updates ?? []).map((row) => editItem(row.id, updated));
  const deletes = (edits.deletes ?? []).map((id) => editItem(id, deleted));
  const failed = [...adds, ...updates, ...deletes].some((row) => !row.success);
  if (rollbackOnFailure && failed && inserted + updated + deleted > 0) indeterminateEdit();
  return { rollbackOnFailure, committed: !failed || !rollbackOnFailure, adds, updates, deletes };
}
