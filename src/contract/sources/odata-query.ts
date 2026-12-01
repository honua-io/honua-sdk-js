import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import {
  type HonuaOdataAdvertisedCapabilities,
  type HonuaOdataEntitySet,
  type HonuaOdataMetadata,
  type HonuaOdataQueryParams,
  type OdataSpatialFilterContext,
  buildOdataSpatialFilter,
  odataFieldSchema,
  rewriteWhereToOdataFilter,
} from "../../core/odata.js";
import type { GeoServicesSpatialRel, HonuaFieldInfo } from "../../core/types.js";
import {
  type QueryFilterSpatialPredicate,
  andQueryFilters,
  compileQueryFilterToOData,
  temporalFilterToExpression,
} from "../query-filter.js";
import type { Capability, Query, SourceDescriptor, SourceId } from "../types.js";
import { queryFilterContext } from "./query-helpers.js";

const ODATA_SPATIAL_REL: Partial<Record<QueryFilterSpatialPredicate, GeoServicesSpatialRel>> = {
  intersects: "esriSpatialRelIntersects",
  "bbox-intersects": "esriSpatialRelEnvelopeIntersects",
};

interface FieldTreeNode {
  readonly select: string[];
  readonly children: Map<string, FieldTreeNode>;
}

class OdataFieldPathTree {
  private readonly root: FieldTreeNode = { select: [], children: new Map() };

  public insert(field: string): void {
    const segments = field.split(".");
    if (segments.length === 1) {
      this.root.select.push(segments[0]);
      return;
    }
    let cursor = this.root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i];
      let child = cursor.children.get(seg);
      if (!child) {
        child = { select: [], children: new Map() };
        cursor.children.set(seg, child);
      }
      cursor = child;
    }
    cursor.select.push(segments[segments.length - 1]);
  }

  public toSelectAndExpand(): { select: string[]; expand: string[] } {
    const expand: string[] = [];
    for (const [name, child] of this.root.children) {
      const inner = serializeFieldNode(child);
      expand.push(inner === "" ? name : `${name}(${inner})`);
    }
    return { select: this.root.select, expand };
  }
}

function serializeFieldNode(node: FieldTreeNode): string {
  const parts: string[] = [];
  if (node.select.length > 0) parts.push(`$select=${node.select.join(",")}`);
  if (node.children.size > 0) {
    const segs: string[] = [];
    for (const [name, child] of node.children) {
      const inner = serializeFieldNode(child);
      segs.push(inner === "" ? name : `${name}(${inner})`);
    }
    parts.push(`$expand=${segs.join(",")}`);
  }
  return parts.join(";");
}

export function splitOdataOutFields(outFields: ReadonlyArray<string>): { select: string[]; expand: string[] } {
  const tree = new OdataFieldPathTree();
  for (const field of outFields) tree.insert(field);
  return tree.toSelectAndExpand();
}

export function isOdataGeometryFieldName(field: string, resolved: string | undefined): boolean {
  if (resolved && field === resolved) return true;
  if (resolved) return false;
  const lower = field.toLowerCase();
  return lower === "geometry" || lower === "geography" || lower === "shape";
}

export async function resolveOdataGeometryColumn(
  entity: HonuaOdataEntitySet,
  descriptor: SourceDescriptor,
): Promise<string | undefined> {
  const schemaCol = descriptor.schema?.fields?.find(
    (f) => f.type === "geometry" || f.type === "esriFieldTypeGeometry",
  )?.name;
  if (schemaCol) return schemaCol;
  try {
    const meta = await entity.metadata();
    const typeName = meta.entitySets[entity.entitySetName];
    const fields = (typeName ? meta.fields[typeName] : undefined) ?? [];
    return fields.find((f) => f.isSpatial)?.name;
  } catch {
    return undefined;
  }
}

async function resolveOdataSpatialFields(entity: HonuaOdataEntitySet) {
  const meta = await entity.metadata().catch(() => undefined);
  const typeName = meta ? meta.entitySets[entity.entitySetName] : undefined;
  return (typeName && meta ? meta.fields[typeName] : undefined) ?? [];
}

export interface BuildOdataParamsInput<T> {
  readonly entity: HonuaOdataEntitySet;
  readonly descriptor: SourceDescriptor;
  readonly request: Query<T> | undefined;
  readonly countMode: "include" | "omit";
  readonly geomColumn?: string;
}

async function compileOdataQueryFilter<T>(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly descriptor: SourceDescriptor;
  readonly request: Query<T>;
  readonly geomColumn: string | undefined;
}): Promise<string | undefined> {
  const { entity, descriptor, request, geomColumn } = input;
  const ctx = queryFilterContext(descriptor, geomColumn);
  const temporalExpression = request.temporalFilter
    ? temporalFilterToExpression(request.temporalFilter, ctx)
    : undefined;
  if (request.temporalFilter && temporalExpression === undefined) {
    throw new HonuaCapabilityNotSupportedError("temporalFilter.field", descriptor.protocol, descriptor.id);
  }
  const expression = andQueryFilters(request.filter, temporalExpression);
  if (!expression) return undefined;
  const spatialFields = await resolveOdataSpatialFields(entity);
  const spatialContext: OdataSpatialFilterContext = {
    ...(geomColumn ? { geometryColumn: geomColumn } : {}),
    ...(spatialFields.length > 0 ? { geometryFields: spatialFields } : {}),
  };
  const fieldTypes = {
    ...Object.fromEntries(spatialFields.map((field) => [field.name, field.type])),
    ...ctx.fieldTypes,
  };
  return compileQueryFilterToOData(expression, { ...ctx, fieldTypes }, (node) => {
    const spatialRel = ODATA_SPATIAL_REL[node.operator];
    if (!spatialRel) {
      throw new HonuaCapabilityNotSupportedError(`filter.spatial.${node.operator}`, descriptor.protocol, descriptor.id);
    }
    return buildOdataSpatialFilter(
      { geometry: node.geometry.geometry, geometryType: node.geometry.geometryType, spatialRel },
      spatialContext,
    );
  });
}

async function buildOdataFilterClause<T>(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly descriptor: SourceDescriptor;
  readonly request: Query<T>;
  readonly geomColumn: string | undefined;
}): Promise<string | undefined> {
  const { entity, descriptor, request, geomColumn } = input;
  const filterParts: string[] = [];
  if (request.where !== undefined && request.where !== "") {
    const rewritten = rewriteWhereToOdataFilter(request.where);
    if (rewritten !== "") filterParts.push(rewritten);
  }
  const typedFilter = await compileOdataQueryFilter({ entity, descriptor, request, geomColumn });
  if (typedFilter !== undefined) filterParts.push(typedFilter);
  if (request.spatialFilter) {
    const spatialFields = await resolveOdataSpatialFields(entity);
    const ctx: OdataSpatialFilterContext = {
      ...(geomColumn ? { geometryColumn: geomColumn } : {}),
      ...(spatialFields.length > 0 ? { geometryFields: spatialFields } : {}),
    };
    filterParts.push(buildOdataSpatialFilter(request.spatialFilter, ctx));
  }
  if (filterParts.length === 0) return undefined;
  return filterParts.length === 1 ? filterParts[0] : filterParts.map((part) => `(${part})`).join(" and ");
}

async function buildOdataProjection<T>(input: {
  readonly entity: HonuaOdataEntitySet;
  readonly request: Query<T>;
  readonly geomColumn: string | undefined;
}): Promise<Pick<HonuaOdataQueryParams, "select" | "expand">> {
  const { entity, request, geomColumn } = input;
  if (request.fields && request.fields.length > 0) {
    const split = splitOdataOutFields(request.fields);
    let rootSelect = split.select;
    if (request.includeGeometry === false) {
      rootSelect = rootSelect.filter((f) => !isOdataGeometryFieldName(f, geomColumn));
    } else if (geomColumn && !rootSelect.includes(geomColumn)) {
      rootSelect = [...rootSelect, geomColumn];
    }
    return {
      ...(rootSelect.length > 0 ? { select: rootSelect } : {}),
      ...(split.expand.length > 0 ? { expand: split.expand } : {}),
    };
  }
  if (request.includeGeometry !== false) return {};
  const allFields = await resolveOdataSpatialFields(entity);
  const nonSpatial = allFields
    .filter((f) => !f.isSpatial && (geomColumn === undefined || f.name !== geomColumn))
    .map((f) => f.name);
  return nonSpatial.length > 0 ? { select: nonSpatial } : {};
}

export async function buildOdataParams<T>(input: BuildOdataParamsInput<T>): Promise<HonuaOdataQueryParams> {
  const { entity, descriptor, request, countMode, geomColumn } = input;
  const count = countMode === "include" ? { count: true as const } : {};
  if (!request) return { ...count };
  if (request.ids !== undefined) {
    throw new HonuaCapabilityNotSupportedError("query.ids", descriptor.protocol, descriptor.id);
  }
  const filter = await buildOdataFilterClause({ entity, descriptor, request, geomColumn });
  const projection = await buildOdataProjection({ entity, request, geomColumn });
  const orderBy =
    request.orderBy && request.orderBy.length > 0
      ? request.orderBy.map((s) => (s.direction === "desc" ? `${s.field} desc` : s.field))
      : undefined;
  return {
    ...count,
    ...(filter !== undefined ? { filter } : {}),
    ...projection,
    ...(orderBy !== undefined ? { orderBy } : {}),
    ...(request.pagination?.limit !== undefined ? { top: request.pagination.limit } : {}),
    ...(request.pagination?.offset !== undefined && request.pagination.offset > 0
      ? { skip: request.pagination.offset }
      : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

/**
 * Lazy, per-source negotiator that fetches `$metadata` exactly once and
 * intersects the declared capability set with `Capabilities.*` annotations.
 */
export class OdataCapabilityNegotiator {
  private readonly entity: HonuaOdataEntitySet;
  private readonly declared: ReadonlyArray<Capability>;
  private metaPromise: Promise<HonuaOdataMetadata> | undefined;
  private fieldsCache: ReadonlyArray<HonuaFieldInfo> | undefined;

  public constructor(entity: HonuaOdataEntitySet, declared: ReadonlySet<Capability>) {
    this.entity = entity;
    this.declared = [...declared];
  }

  public async ensureAdvertised(descriptor: SourceDescriptor, capability: Capability): Promise<void> {
    if (!this.declared.includes(capability)) return;
    const meta = await this.materialize().catch(() => undefined);
    if (!meta) return;
    const advertised: HonuaOdataAdvertisedCapabilities = meta.capabilities[this.entity.entitySetName] ?? {};
    if (advertisedFlag(advertised, capability) === false) {
      throw new HonuaCapabilityNotSupportedError(capability, descriptor.protocol, descriptor.id);
    }
  }

  public async fieldsFor(_sourceId: SourceId): Promise<ReadonlyArray<HonuaFieldInfo>> {
    void _sourceId;
    if (this.fieldsCache) return this.fieldsCache;
    try {
      const meta = await this.materialize();
      this.fieldsCache = odataFieldSchema(meta, this.entity.entitySetName);
      return this.fieldsCache;
    } catch {
      this.fieldsCache = [];
      return this.fieldsCache;
    }
  }

  public async keyFields(_sourceId: SourceId): Promise<ReadonlyArray<string>> {
    void _sourceId;
    const meta = await this.materialize().catch(() => undefined);
    if (!meta) return [];
    const typeName = meta.entitySets[this.entity.entitySetName];
    return typeName ? (meta.keys[typeName] ?? []) : [];
  }

  public metadata(): Promise<HonuaOdataMetadata> {
    return this.materialize();
  }

  public async keyField(sourceId: SourceId): Promise<string> {
    const keys = await this.keyFields(sourceId);
    if (keys.length === 1) return keys[0];
    if (keys.includes("ObjectId")) return "ObjectId";
    return keys[0] ?? "ObjectId";
  }

  public async batchAdvertised(): Promise<boolean> {
    const meta = await this.materialize().catch(() => undefined);
    if (!meta) return true;
    return meta.capabilities[this.entity.entitySetName]?.batch !== false;
  }

  private materialize(): Promise<HonuaOdataMetadata> {
    if (!this.metaPromise) {
      this.metaPromise = this.entity.metadata();
    }
    return this.metaPromise;
  }
}

function advertisedFlag(advertised: HonuaOdataAdvertisedCapabilities, capability: Capability): boolean | undefined {
  switch (capability) {
    case "query":
    case "stream":
    case "queryObjectIds":
      return advertised.query;
    case "applyEdits":
      if (advertised.insert === false && advertised.update === false && advertised.delete === false) {
        return false;
      }
      return undefined;
    default:
      return undefined;
  }
}
