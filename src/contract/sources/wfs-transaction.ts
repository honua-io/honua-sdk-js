import type { WfsTransactionSummary } from "../../core/wfs-capabilities.js";
import { geoJsonGeometryToGml } from "../../core/wfs-filter.js";
import { HonuaWfsProtocolError } from "../../query-planner/wfs-protocol-module.js";
import type { EditEnvelope, EditOutcome, EditResult, FeatureId } from "../types.js";

export interface WfsTransactionBodyInput<T> {
  readonly typeName: string;
  readonly envelope: EditEnvelope<T>;
  readonly featureNamespace: string | undefined;
  readonly srsName: string | undefined;
  readonly geometryProperty: string | undefined;
}

export function buildTransactionBody<T>(input: WfsTransactionBodyInput<T>): string {
  const { typeName, envelope, featureNamespace, srsName, geometryProperty } = input;
  const releaseAction = envelope.rollbackOnFailure ? "ALL" : "SOME";
  const { prefix } = splitTypeName(typeName);
  const featureNs = prefix ? (featureNamespace ?? syntheticFeatureNamespace(prefix)) : undefined;
  const featureNsAttr = prefix && featureNs ? ` xmlns:${prefix}="${escapeXmlAttr(featureNs)}"` : "";
  const adds = envelope.adds ?? [];
  const blocks: string[] = adds.map((add, i) =>
    buildInsertBlock({ typeName, feature: add, handle: wfsInsertHandle(i), srsName, geometryProperty }),
  );
  let handleCounter = adds.length;
  for (const update of envelope.updates ?? []) {
    handleCounter += 1;
    blocks.push(
      buildUpdateBlock({ typeName, feature: update, handle: `upd-${handleCounter}`, srsName, geometryProperty }),
    );
  }
  for (const id of envelope.deletes ?? []) {
    handleCounter += 1;
    blocks.push(buildDeleteBlock(typeName, id, `del-${handleCounter}`));
  }
  return `<wfs:Transaction xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"${featureNsAttr} service="WFS" version="2.0.0" releaseAction="${releaseAction}">${blocks.join("")}</wfs:Transaction>`;
}

function splitTypeName(typeName: string): { prefix: string | undefined; local: string } {
  const colon = typeName.indexOf(":");
  if (colon < 0) return { prefix: undefined, local: typeName };
  return { prefix: typeName.slice(0, colon), local: typeName.slice(colon + 1) };
}

function syntheticFeatureNamespace(prefix: string): string {
  return `urn:honua:wfs:feature-namespace:${prefix}`;
}

interface InsertBlockInput<T> {
  readonly typeName: string;
  readonly feature: { attributes: T; geometry?: Record<string, unknown> | null };
  readonly handle: string;
  readonly srsName: string | undefined;
  readonly geometryProperty: string | undefined;
}

function buildInsertBlock<T>(input: InsertBlockInput<T>): string {
  const { typeName, feature, handle, srsName, geometryProperty } = input;
  const attributes = feature.attributes as Record<string, unknown>;
  const propertyXml = Object.entries(attributes)
    .filter(([, value]) => value !== undefined)
    .map(
      ([key, value]) => `<${escapeXmlElement(key)}>${escapeXmlText(formatLiteral(value))}</${escapeXmlElement(key)}>`,
    )
    .join("");
  const geometryXml = feature.geometry ? (geoJsonGeometryToGml(feature.geometry, srsName) ?? "") : "";
  const property = geometryXml ? escapeXmlElement(requireTransactionGeometryProperty(geometryProperty)) : "";
  const featureXml = `<${escapeXmlElement(typeName)}>${propertyXml}${geometryXml ? `<${property}>${geometryXml}</${property}>` : ""}</${escapeXmlElement(typeName)}>`;
  return `<wfs:Insert handle="${handle}">${featureXml}</wfs:Insert>`;
}

interface UpdateBlockInput<T> {
  readonly typeName: string;
  readonly feature: { id?: FeatureId; attributes: T; geometry?: Record<string, unknown> | null };
  readonly handle: string;
  readonly srsName: string | undefined;
  readonly geometryProperty: string | undefined;
}

function buildUpdateBlock<T>(input: UpdateBlockInput<T>): string {
  const { typeName, feature, handle, srsName, geometryProperty } = input;
  const attributes = feature.attributes as Record<string, unknown>;
  const properties = Object.entries(attributes)
    .filter(([, value]) => value !== undefined)
    .map(
      ([key, value]) =>
        `<wfs:Property><wfs:ValueReference>${escapeXmlText(key)}</wfs:ValueReference><wfs:Value>${escapeXmlText(formatLiteral(value))}</wfs:Value></wfs:Property>`,
    )
    .join("");
  const geometryXml = feature.geometry
    ? `<wfs:Property><wfs:ValueReference>${escapeXmlText(requireTransactionGeometryProperty(geometryProperty))}</wfs:ValueReference><wfs:Value>${geoJsonGeometryToGml(feature.geometry, srsName) ?? ""}</wfs:Value></wfs:Property>`
    : "";
  const filter =
    feature.id !== undefined
      ? `<fes:Filter><fes:ResourceId rid="${escapeXmlAttr(String(feature.id))}"/></fes:Filter>`
      : "";
  return `<wfs:Update handle="${handle}" typeName="${escapeXmlAttr(typeName)}">${properties}${geometryXml}${filter}</wfs:Update>`;
}

function requireTransactionGeometryProperty(geometryProperty: string | undefined): string {
  if (geometryProperty === undefined) {
    throw new HonuaWfsProtocolError(
      "unresolved-geometry-property",
      "WFS transaction geometry requires the feature type's geometry property; set locator.geometryName or make DescribeFeatureType reachable",
    );
  }
  return geometryProperty;
}

function buildDeleteBlock(typeName: string, id: FeatureId, handle: string): string {
  return `<wfs:Delete handle="${handle}" typeName="${escapeXmlAttr(typeName)}"><fes:Filter><fes:ResourceId rid="${escapeXmlAttr(String(id))}"/></fes:Filter></wfs:Delete>`;
}

function formatLiteral(value: unknown): string {
  if (value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return String(value);
}

function escapeXmlAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeXmlElement(name: string): string {
  return name.replace(/[^A-Za-z0-9_:.-]/g, "_");
}

function escapeXmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function wfsInsertHandle(idx: number): string {
  return `add-${idx + 1}`;
}

function mapWfsInsertOutcomes(addCount: number, summary: WfsTransactionSummary): EditOutcome[] {
  let anyHandleEchoed = false;
  const insertByHandle = new Map<string, ReadonlyArray<string>>();
  for (const bucket of summary.insertResults) {
    if (bucket.handle !== undefined) {
      anyHandleEchoed = true;
      insertByHandle.set(bucket.handle, bucket.ids);
    }
  }
  return Array.from({ length: addCount }, (_, idx) => {
    const matchedIds = anyHandleEchoed ? insertByHandle.get(wfsInsertHandle(idx)) : summary.insertResults[idx]?.ids;
    const insertedId = matchedIds?.[0];
    const ok = anyHandleEchoed ? matchedIds !== undefined : idx < summary.totalInserted;
    return insertedId !== undefined ? { success: ok, id: insertedId } : { success: ok };
  });
}

function mapWfsUpdateOutcomes<T>(
  updates: ReadonlyArray<{ id?: FeatureId; attributes: T }>,
  totalUpdated: number,
  malformedUpdateIndices: ReadonlySet<number>,
): EditOutcome[] {
  const updated: EditOutcome[] = [];
  let validUpdateIdx = 0;
  for (const [idx, update] of updates.entries()) {
    if (malformedUpdateIndices.has(idx)) {
      updated.push({ success: false, error: { code: 400, description: "update.id is required" } });
      continue;
    }
    const success = validUpdateIdx < totalUpdated;
    updated.push(update.id !== undefined ? { success, id: update.id } : { success });
    validUpdateIdx += 1;
  }
  return updated;
}

export function canonicalEditResultFromTransaction<T>(
  envelope: EditEnvelope<T>,
  summary: WfsTransactionSummary,
  malformedUpdateIndices: ReadonlySet<number> = new Set(),
): EditResult {
  const added = mapWfsInsertOutcomes((envelope.adds ?? []).length, summary);
  const updated = mapWfsUpdateOutcomes(envelope.updates ?? [], summary.totalUpdated, malformedUpdateIndices);
  const deleted: EditOutcome[] = (envelope.deletes ?? []).map((id, idx) => ({
    id,
    success: idx < summary.totalDeleted,
  }));
  return { added, updated, deleted };
}
