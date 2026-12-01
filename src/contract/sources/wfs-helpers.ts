import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { HonuaWfsFeatureType, OutputFormatChoice } from "../../core/wfs.js";
import { createQueryIr } from "../../query-planner/ir.js";
import {
  type CanonicalQuery,
  HonuaQueryPlanningError,
  type WfsProtocolCompiledQueryV1,
} from "../../query-planner/types.js";
import { buildWfsPostGetFeatureBody, wfsProtocolModule } from "../../query-planner/wfs-protocol-module.js";
import { wfsSpatialFilterNeedsGeometryProperty, wfsSrsNameFromOutSr } from "../../query-planner/wfs-v1.js";
import type { Capability, Query, SourceDescriptor } from "../types.js";

export interface WfsLocatorParts {
  readonly url: string;
  readonly typeName: string;
  readonly featureNamespace: string | undefined;
  readonly srsName: string | undefined;
  readonly geometryName: string | undefined;
}

export function normalizeWfsModuleQuery<T>(request: Query<T> | undefined): Query<T> | undefined {
  if (request === undefined) return undefined;
  const omitWhere = request.where === "";
  const pagination = request.pagination;
  const omitLimit = pagination?.limit !== undefined && pagination.limit < 0;
  const omitOffset = pagination?.offset !== undefined && pagination.offset < 0;
  if (!omitWhere && !omitLimit && !omitOffset) return request;
  const { where: _where, pagination: _pagination, ...rest } = request;
  void _where;
  void _pagination;
  const normalizedPagination =
    pagination === undefined
      ? undefined
      : {
          ...(!omitOffset && pagination.offset !== undefined ? { offset: pagination.offset } : {}),
          ...(!omitLimit && pagination.limit !== undefined ? { limit: pagination.limit } : {}),
        };
  return {
    ...rest,
    ...(!omitWhere && request.where !== undefined ? { where: request.where } : {}),
    ...(normalizedPagination !== undefined ? { pagination: normalizedPagination } : {}),
  };
}

export function isWfsPropertyName(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/.test(value);
}

export function requireWfsLocator(descriptor: SourceDescriptor): WfsLocatorParts {
  const { url, typeName, featureNamespace, srsName, geometryName } = descriptor.locator;
  if (typeof url !== "string" || url.length === 0) {
    throw new Error(`createDataset: source "${descriptor.id}" (wfs) requires locator.url`);
  }
  if (typeof typeName !== "string" || typeName.length === 0) {
    throw new Error(`createDataset: source "${descriptor.id}" (wfs) requires locator.typeName`);
  }
  if (featureNamespace !== undefined && (typeof featureNamespace !== "string" || featureNamespace.length === 0)) {
    throw new Error(
      `createDataset: source "${descriptor.id}" (wfs) locator.featureNamespace must be a non-empty string`,
    );
  }
  if (geometryName !== undefined && (typeof geometryName !== "string" || !isWfsPropertyName(geometryName))) {
    throw new Error(
      `createDataset: source "${descriptor.id}" (wfs) locator.geometryName must be a valid geometry property name`,
    );
  }
  return {
    url,
    typeName,
    featureNamespace: typeof featureNamespace === "string" ? featureNamespace : undefined,
    srsName: wfsSrsNameFromOutSr(srsName),
    geometryName: typeof geometryName === "string" ? geometryName : undefined,
  };
}

export function stripWfsDrainFields<T>(request: Query<T> | undefined): Query<T> {
  const { fields: _outFields, pagination: _pagination, includeGeometry: _returnGeometry, ...drained } = request ?? {};
  void _outFields;
  void _pagination;
  void _returnGeometry;
  return drained;
}

export interface WfsGetFeatureJsonInput {
  readonly featureType: HonuaWfsFeatureType;
  readonly choice: OutputFormatChoice;
  readonly featureNamespace: string | undefined;
  readonly compiled: WfsProtocolCompiledQueryV1;
  readonly signal?: AbortSignal;
}

function buildWfsPostBodyIfNeeded(
  compiled: WfsProtocolCompiledQueryV1,
  outputFormat: string,
  namespace: { prefix: string; uri: string } | undefined,
): string | undefined {
  if (compiled.method !== "POST" || compiled.filter === undefined) return undefined;
  const startIndex = compiled.startIndex !== undefined && compiled.startIndex > 0 ? compiled.startIndex : undefined;
  return buildWfsPostGetFeatureBody({
    typeName: compiled.typeName,
    filter: compiled.filter,
    count: compiled.count,
    startIndex,
    outputFormat,
    ...(namespace !== undefined ? { namespace } : {}),
    ...(compiled.propertyName !== undefined ? { propertyNames: compiled.propertyName } : {}),
    ...(compiled.sortBy !== undefined ? { sortBy: compiled.sortBy } : {}),
    ...(compiled.srsName !== undefined ? { srsName: compiled.srsName } : {}),
  });
}

function buildWfsGetFeatureParams(input: WfsGetFeatureJsonInput): Parameters<HonuaWfsFeatureType["getFeature"]>[0] {
  const { choice, featureNamespace, compiled, signal } = input;
  const typePrefix = compiled.typeName.includes(":")
    ? compiled.typeName.slice(0, compiled.typeName.indexOf(":"))
    : undefined;
  const namespace =
    typePrefix !== undefined && featureNamespace !== undefined
      ? { prefix: typePrefix, uri: featureNamespace }
      : undefined;
  const startIndex = compiled.startIndex !== undefined && compiled.startIndex > 0 ? compiled.startIndex : undefined;
  const body = buildWfsPostBodyIfNeeded(compiled, choice.format, namespace);
  return {
    method: compiled.method,
    outputFormat: choice.format,
    ...(namespace !== undefined ? { namespace } : {}),
    ...(compiled.method === "GET" && compiled.filter !== undefined ? { filter: compiled.filter } : {}),
    ...(compiled.bbox !== undefined ? { bbox: compiled.bbox } : {}),
    ...(compiled.propertyName !== undefined ? { propertyName: [...compiled.propertyName] } : {}),
    ...(compiled.sortBy !== undefined ? { sortBy: compiled.sortBy } : {}),
    ...(compiled.count !== undefined ? { count: compiled.count } : {}),
    ...(startIndex !== undefined ? { startIndex } : {}),
    ...(compiled.srsName !== undefined ? { srsName: compiled.srsName } : {}),
    ...(signal ? { signal } : {}),
    ...(body !== undefined ? { body } : {}),
  };
}

export async function runGetFeatureJson(input: WfsGetFeatureJsonInput): Promise<unknown> {
  const response = await input.featureType.getFeature(buildWfsGetFeatureParams(input));
  if (response.kind !== "json") {
    throw new HonuaCapabilityNotSupportedError(
      "query",
      "wfs",
      `WFS GetFeature returned ${response.contentType}; canonical surface only carries JSON. Reach the wire through Source.protocol("wfs")`,
    );
  }
  return response.data;
}

export class WfsSourceRuntime {
  public readonly descriptor: SourceDescriptor;
  public readonly caps: ReadonlySet<Capability>;
  public readonly locator: WfsLocatorParts;
  public readonly module: ReturnType<typeof wfsProtocolModule>;
  public readonly discovered: Exclude<ReturnType<ReturnType<typeof wfsProtocolModule>["discover"]>, Promise<unknown>>;
  public readonly featureType: HonuaWfsFeatureType;
  private cachedFormat: OutputFormatChoice | undefined;
  private geometryResolvedDescriptor: SourceDescriptor | undefined;

  public constructor(descriptor: SourceDescriptor, client: HonuaClient) {
    this.descriptor = descriptor;
    this.locator = requireWfsLocator(descriptor);
    this.module = wfsProtocolModule(client);
    const discovered = this.module.discover(descriptor);
    if (discovered instanceof Promise) {
      throw new Error("wfs: built-in source construction requires synchronous protocol-module discovery");
    }
    this.discovered = discovered;
    this.featureType = discovered.adapter;
    this.caps = discovered.capabilities;
  }

  public async negotiateJsonOrThrow(signal?: AbortSignal): Promise<OutputFormatChoice> {
    if (this.cachedFormat) return this.cachedFormat;
    const snapshot = await this.featureType.root.capabilities(signal ? { signal } : undefined);
    const choice = this.featureType.root.negotiateOutputFormat(snapshot);
    if (!choice) throw new HonuaCapabilityNotSupportedError("query", this.descriptor.protocol, this.descriptor.id);
    if (choice.kind !== "json") {
      throw new HonuaCapabilityNotSupportedError(
        "query",
        this.descriptor.protocol,
        `${this.descriptor.id} (server advertises only ${choice.format}; reach raw GML through Source.protocol("wfs"))`,
      );
    }
    this.cachedFormat = choice;
    return choice;
  }

  public async resolveGeometryProperty(signal?: AbortSignal): Promise<string> {
    if (this.locator.geometryName !== undefined) return this.locator.geometryName;
    return this.featureType.geometryPropertyName(signal ? { signal } : undefined);
  }

  public async geometryBoundDescriptor(signal?: AbortSignal): Promise<SourceDescriptor> {
    if (this.locator.geometryName !== undefined) return this.descriptor;
    if (!this.geometryResolvedDescriptor) {
      const resolved = await this.resolveGeometryProperty(signal);
      this.geometryResolvedDescriptor = {
        ...this.descriptor,
        locator: { ...this.descriptor.locator, geometryName: resolved },
      };
    }
    return this.geometryResolvedDescriptor;
  }

  public async compileQuery<T>(
    request: Query<T> | undefined,
    operation: "query" | "queryAll",
  ): Promise<WfsProtocolCompiledQueryV1> {
    try {
      return await this.compileQueryInner(request, operation);
    } catch (error) {
      if (error instanceof HonuaQueryPlanningError && error.reason === "unsupported-query") {
        throw new HonuaCapabilityNotSupportedError(
          "query",
          this.descriptor.protocol,
          `${this.descriptor.id} (${error.message})`,
        );
      }
      throw error;
    }
  }

  private async compileQueryInner<T>(
    request: Query<T> | undefined,
    operation: "query" | "queryAll",
  ): Promise<WfsProtocolCompiledQueryV1> {
    if (request?.ids !== undefined) {
      throw new HonuaCapabilityNotSupportedError("query.ids", this.descriptor.protocol, this.descriptor.id);
    }
    const normalizedRequest = normalizeWfsModuleQuery(request);
    const buildIr = (source: SourceDescriptor) =>
      normalizedRequest === undefined
        ? createQueryIr({ descriptor: source })
        : createQueryIr({ descriptor: source, query: normalizedRequest });
    const toCanonical = (ir: ReturnType<typeof buildIr>): CanonicalQuery =>
      request?.where === ""
        ? Object.freeze({ ...ir.query, where: Object.freeze({ kind: "source-native" as const, expression: "" }) })
        : ir.query;
    let ir = buildIr(this.descriptor);
    let query = toCanonical(ir);
    if (ir.source.geometryProperty === undefined && wfsSpatialFilterNeedsGeometryProperty(query)) {
      ir = buildIr(await this.geometryBoundDescriptor(request?.signal));
      query = toCanonical(ir);
    }
    return this.module.compile({ source: ir.source, query, operation });
  }
}
