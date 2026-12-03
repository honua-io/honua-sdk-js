import type { HonuaClient } from "../../core/client.js";
import type { HonuaOdataEntitySet } from "../../core/odata.js";
import {
  createOdataProtocolCompiledQuery,
  odataProtocolModule,
  odataProtocolResultFromPage,
} from "../../query-planner/odata-protocol-module.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import type {
  AdapterKind,
  Capability,
  CapabilityAwareSource,
  CapabilityPolicy,
  EditEnvelope,
  EditResult,
  FeatureId,
  Query,
  Result,
  SourceDescriptor,
} from "../types.js";
import type { OdataCapabilityNegotiator } from "./odata-query.js";
import { type SourceImplementation, ensureCapability, makeSource } from "./shared.js";

const loadOdataQuery = () => import("./odata-query.js");

/** JSON write policy for the canonical OData source adapter. */
export type OdataWriteEncoding = "legacy" | "lossless-json";

/** Options for {@link odataSource}. */
export interface OdataSourceOptions {
  /**
   * Opt into metadata-driven exact EDM body and key encoding. `Edm.Int64`
   * and `Edm.Decimal` values become validated JSON strings and request media
   * types receive `IEEE754Compatible=true` only when required. Defaults to
   * `legacy`, preserving the original JSON bytes and key formatting.
   */
  readonly writeEncoding?: OdataWriteEncoding;
}

interface OdataDeps {
  readonly descriptor: SourceDescriptor;
  readonly module: ReturnType<typeof odataProtocolModule>;
  readonly discovered: Exclude<ReturnType<ReturnType<typeof odataProtocolModule>["discover"]>, Promise<unknown>>;
  readonly entity: HonuaOdataEntitySet;
  readonly caps: ReadonlySet<Capability>;
  readonly writeEncoding: OdataWriteEncoding;
}

class OdataSourceImpl<T> implements Partial<SourceImplementation<T>> {
  private negotiationPromise: Promise<OdataCapabilityNegotiator> | undefined;

  public constructor(private readonly deps: OdataDeps) {}

  private cap(c: Capability): void {
    ensureCapability(this.deps.descriptor, this.deps.caps, c);
  }

  private getNegotiation(): Promise<OdataCapabilityNegotiator> {
    this.negotiationPromise ??= loadOdataQuery().then(
      ({ OdataCapabilityNegotiator }) => new OdataCapabilityNegotiator(this.deps.entity, this.deps.caps),
    );
    return this.negotiationPromise;
  }

  private async prepareRead(request: Query<T> | undefined, countMode: "include" | "omit") {
    const { descriptor, entity } = this.deps;
    const [negotiation, { buildOdataParams, resolveOdataGeometryColumn }] = await Promise.all([
      this.getNegotiation(),
      loadOdataQuery(),
    ]);
    await negotiation.ensureAdvertised(descriptor, "query");
    const geomColumn = await resolveOdataGeometryColumn(entity, descriptor);
    const params = await buildOdataParams({ entity, descriptor, request, countMode, geomColumn });
    return { geomColumn, params, negotiation };
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, discovered, entity, module } = this.deps;
    const { geomColumn, params, negotiation } = await this.prepareRead(request, "include");
    return module.execute<T>(discovered, {
      compiled: createOdataProtocolCompiledQuery(entity.entitySet, "query", params),
      operation: "query",
      query: {
        count: true,
        fields: await negotiation.fieldsFor(descriptor.id),
        ...(request?.includeGeometry !== undefined ? { returnGeometry: request.includeGeometry } : {}),
        ...(geomColumn ? { geometryColumn: geomColumn } : {}),
      },
      ...(request?.signal ? { signal: request.signal } : {}),
    });
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, discovered, entity, module } = this.deps;
    const { geomColumn, params, negotiation } = await this.prepareRead(request, "include");
    const limit = request?.pagination?.limit;
    return module.execute<T>(discovered, {
      compiled: createOdataProtocolCompiledQuery(entity.entitySet, "queryAll", params),
      operation: "queryAll",
      query: {
        count: true,
        fields: await negotiation.fieldsFor(descriptor.id),
        ...(request?.includeGeometry !== undefined ? { returnGeometry: request.includeGeometry } : {}),
        ...(geomColumn ? { geometryColumn: geomColumn } : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
      ...(request?.signal ? { signal: request.signal } : {}),
    });
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { descriptor, entity } = this.deps;
    const { geomColumn, params, negotiation } = await this.prepareRead(request, "omit");
    const fields = await negotiation.fieldsFor(descriptor.id);
    for await (const page of entity.queryStream<Record<string, unknown>>(params)) {
      yield odataProtocolResultFromPage<T>(descriptor, page, fields, request?.includeGeometry, geomColumn);
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    const { descriptor, entity } = this.deps;
    const { params, negotiation } = await this.prepareRead(request, "omit");
    const keyField = await negotiation.keyField(descriptor.id);
    const { expand: _expand, ...restParams } = params;
    void _expand;
    const limit = request?.pagination?.limit;
    const drained = await entity.queryAll<Record<string, unknown>>({ ...restParams, select: [keyField] });
    const ids: FeatureId[] = [];
    for (const row of drained.rows) {
      const value = row[keyField];
      if (value !== undefined && value !== null) ids.push(typeof value === "number" ? value : String(value));
    }
    return typeof limit === "number" && limit >= 0 && ids.length > limit ? ids.slice(0, limit) : ids;
  }

  public async applyEdits(envelope: EditEnvelope<T>): Promise<EditResult> {
    this.cap("applyEdits");
    const { descriptor, entity, writeEncoding } = this.deps;
    const negotiation = await this.getNegotiation();
    await negotiation.ensureAdvertised(descriptor, "applyEdits");
    const keyFields = await negotiation.keyFields(descriptor.id);
    const editsModule = await import("./odata-edits.js");
    const prepared =
      writeEncoding === "lossless-json"
        ? await this.prepareLossless({ envelope, keyFields, negotiation, editsModule })
        : undefined;
    const { atomicOdataApplyEdits, perCallOdataApplyEdits } = editsModule;
    const editInput = { entity, envelope, keyFields, prepared };
    if (envelope.rollbackOnFailure !== true) return perCallOdataApplyEdits(editInput);
    if (await negotiation.batchAdvertised()) return atomicOdataApplyEdits(editInput);
    const result = await perCallOdataApplyEdits(editInput);
    return {
      ...result,
      degraded: [
        ...(result.degraded ?? []),
        {
          capability: "applyEdits",
          protocol: descriptor.protocol,
          reason:
            "rollbackOnFailure was requested but the OData service does not advertise $batch; edits ran per-call without atomicity.",
          sourceId: descriptor.id,
        },
      ],
    };
  }

  private async prepareLossless(input: {
    readonly envelope: EditEnvelope<T>;
    readonly keyFields: readonly string[];
    readonly negotiation: OdataCapabilityNegotiator;
    readonly editsModule: typeof import("./odata-edits.js");
  }) {
    const { envelope, keyFields, negotiation, editsModule } = input;
    return editsModule.prepareLosslessOdataEdits({
      entity: this.deps.entity,
      envelope,
      keyFields,
      metadata: await negotiation.metadata(),
      codec: await editsModule.loadOdataWriteCodec(),
    });
  }
}

/**
 * Adapter factory for an OData v4 entity set.
 */
export function odataSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  ...rest: [policy: CapabilityPolicy, options?: OdataSourceOptions]
): CapabilityAwareSource<T> {
  const [policy, options = {}] = rest;
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const module = odataProtocolModule(client);
  const discovered = module.discover(normalized);
  if (discovered instanceof Promise) {
    throw new Error("odata: built-in source construction requires synchronous protocol-module discovery");
  }
  const writeEncoding = options.writeEncoding ?? "legacy";
  if (writeEncoding !== "legacy" && writeEncoding !== "lossless-json") {
    throw new TypeError('odata: writeEncoding must be "legacy" or "lossless-json"');
  }
  const entity = discovered.adapter;
  const caps = discovered.capabilities;
  const adapters: Partial<Record<AdapterKind, unknown>> = { odata: entity };
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: new OdataSourceImpl<T>({
      descriptor: normalized,
      module,
      discovered,
      entity,
      caps,
      writeEncoding,
    }),
  });
}
