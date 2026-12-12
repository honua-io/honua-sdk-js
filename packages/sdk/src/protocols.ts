import type { BBox, Feature, FeatureCollection, Geometry } from "geojson";
import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, compileFilter, computeFeaturesBBox } from "./filter.js";
import { type HttpTransport, trimTrailingSlashes } from "./http.js";
import { createFeatureStream } from "./realtime.js";
import type {
  EditOptions,
  EditResult,
  FeatureEdits,
  HonuaQuery,
  HonuaSource,
  OpenOptions,
  QueryResult,
  SourceCapabilities,
  SourceField,
  SourceMetadata,
  SourceProtocol,
  StreamOptions,
} from "./types.js";

const DEFAULT_REMOTE_CAPS: SourceCapabilities = {
  query: true,
  filter: true,
  spatialFilter: true,
  pagination: true,
  count: true,
  extent: true,
  edit: true,
  stream: true,
  vectorTiles: false,
  rasterTiles: false,
};

function inferFieldsFromFeatures(features: readonly Feature[]): SourceField[] {
  const seen = new Map<string, SourceField["type"]>();
  for (const f of features.slice(0, 20)) {
    const props = f.properties;
    if (!props) continue;
    for (const [key, val] of Object.entries(props)) {
      if (seen.has(key) || val === null || val === undefined) continue;
      const t =
        typeof val === "number"
          ? "number"
          : typeof val === "boolean"
            ? "boolean"
            : typeof val === "string"
              ? "string"
              : "json";
      seen.set(key, t);
    }
  }
  return Array.from(seen.entries()).map(([name, type]) => ({ name, type }));
}

export function createMemorySource<P extends Record<string, unknown> = Record<string, unknown>>(
  input: {
    readonly id?: string;
    readonly features: FeatureCollection | readonly Feature[];
    readonly capabilities?: Partial<SourceCapabilities>;
    readonly fields?: readonly SourceField[];
  },
  transport: HttpTransport,
): HonuaSource<P> {
  const id = input.id ?? "memory";
  const store: Feature<Geometry, P>[] = Array.isArray(input.features)
    ? (input.features as Feature<Geometry, P>[]).map((f) => ({ ...f }))
    : ((input.features as FeatureCollection).features as Feature<Geometry, P>[]).map((f) => ({ ...f }));

  let nextAutoId = 1;
  for (const f of store) {
    const numericId = typeof f.id === "number" ? f.id : typeof f.id === "string" ? Number(f.id) : Number.NaN;
    if (Number.isInteger(numericId) && numericId >= nextAutoId) {
      nextAutoId = numericId + 1;
    }
  }

  function allocateUniqueId(): number {
    while (store.some((f) => f.id === nextAutoId || String(f.id) === String(nextAutoId))) {
      nextAutoId += 1;
    }
    const allocated = nextAutoId;
    nextAutoId += 1;
    return allocated;
  }

  const capabilities: SourceCapabilities = {
    ...DEFAULT_REMOTE_CAPS,
    ...input.capabilities,
  };

  return {
    id,
    protocol: "memory",

    async inspect() {
      return {
        id,
        protocol: "memory",
        crs: "OGC:CRS84",
        bbox: computeFeaturesBBox(store) ?? undefined,
        featureCount: store.length,
        fields: input.fields ?? inferFieldsFromFeatures(store),
        capabilities,
      };
    },

    async query(query: HonuaQuery = {}): Promise<QueryResult<P>> {
      if (!capabilities.query) {
        throw new HonuaCapabilityNotSupportedError("query", "memory", id);
      }
      const start = performance.now();
      const applied = applyQueryInMemory(store, query);
      return {
        type: "FeatureCollection",
        features: applied.features,
        truncated: applied.truncated,
        nextOffset: applied.nextOffset,
        receipt: {
          sourceId: id,
          protocol: "memory",
          durationMs: Math.round(performance.now() - start),
          featureCount: applied.features.length,
          truncated: applied.truncated,
          pushdown: [],
          timestamp: new Date().toISOString(),
        },
      };
    },

    async count(query) {
      const res = await this.query({ ...query, includeGeometry: false });
      return res.features.length;
    },

    async extent(query) {
      const res = await this.query(query);
      return computeFeaturesBBox(res.features);
    },

    stream(streamOpts?: StreamOptions) {
      if (!capabilities.stream) {
        throw new HonuaCapabilityNotSupportedError("stream", "memory", id);
      }
      return createFeatureStream<P>(id, transport, streamOpts);
    },

    async applyEdits(edits: FeatureEdits<P>, options: EditOptions = {}): Promise<EditResult> {
      if (!capabilities.edit) {
        throw new HonuaCapabilityNotSupportedError("edit", "memory", id);
      }
      const rollbackOnFailure = options.rollbackOnFailure ?? true;
      const snapshot = rollbackOnFailure ? store.slice() : undefined;

      const adds: EditResult["adds"][number][] = [];
      const updates: EditResult["updates"][number][] = [];
      const deletes: EditResult["deletes"][number][] = [];
      let failed = false;

      for (const item of edits.adds ?? []) {
        const nextId = item.id ?? allocateUniqueId();
        if (item.id !== undefined) {
          const numericId = typeof item.id === "number" ? item.id : Number(item.id);
          if (Number.isInteger(numericId) && numericId >= nextAutoId) {
            nextAutoId = numericId + 1;
          }
        }
        store.push({ ...(item as Feature<Geometry, P>), id: nextId });
        adds.push({ id: nextId, success: true });
      }
      for (const item of edits.updates ?? []) {
        const idx = store.findIndex((f) => f.id === item.id);
        if (idx < 0) {
          failed = true;
          updates.push({ id: item.id, success: false, error: "Feature not found" });
        } else {
          store[idx] = { ...(item as Feature<Geometry, P>) };
          updates.push({ id: item.id, success: true });
        }
      }
      for (const targetId of edits.deletes ?? []) {
        const idx = store.findIndex((f) => f.id === targetId);
        if (idx < 0) {
          failed = true;
          deletes.push({ id: targetId, success: false, error: "Feature not found" });
        } else {
          store.splice(idx, 1);
          deletes.push({ id: targetId, success: true });
        }
      }

      if (failed && rollbackOnFailure && snapshot) {
        store.length = 0;
        store.push(...snapshot);
        return { rollbackOnFailure, committed: false, adds, updates, deletes };
      }

      return { rollbackOnFailure, committed: !failed || !rollbackOnFailure, adds, updates, deletes };
    },
  };
}

function buildWhereClause(query: HonuaQuery, dialect: "sql" | "cql2"): string | undefined {
  const parts: string[] = [];
  if (query.where && query.where.trim().length > 0) {
    parts.push(`(${query.where.trim()})`);
  }
  if (query.filter) {
    parts.push(compileFilter(query.filter, dialect));
  }
  return parts.length > 0 ? parts.join(" AND ") : undefined;
}

function extractFeaturesFromPayload<P extends Record<string, unknown>>(payload: unknown): Feature<Geometry, P>[] {
  if (!payload || typeof payload !== "object") return [];
  const doc = payload as Record<string, unknown>;
  if (doc.type === "FeatureCollection" && Array.isArray(doc.features)) {
    return doc.features as Feature<Geometry, P>[];
  }
  if (Array.isArray(doc.features)) {
    return doc.features as Feature<Geometry, P>[];
  }
  if (Array.isArray(doc.value)) {
    // OData collection response
    return (doc.value as Record<string, unknown>[]).map((row, idx) => {
      const geom = (row.geometry ?? row.Geometry ?? null) as Geometry;
      const props: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        if (k !== "geometry" && k !== "Geometry" && !k.startsWith("@odata.")) {
          props[k] = v;
        }
      }
      const id = (row.id ?? row.Id ?? idx) as string | number;
      return { type: "Feature", id, geometry: geom, properties: props as P };
    });
  }
  return [];
}

function defaultStreamUrl(url: string, protocol: SourceProtocol): string {
  const clean = trimTrailingSlashes(url);
  if (protocol === "honua" || protocol === "grpc") {
    return `${clean}/stream`;
  }
  return clean;
}

function extractServerTotalCount(payload: Record<string, unknown>): number | undefined {
  for (const key of ["numberMatched", "totalFeatures", "@odata.count", "count"] as const) {
    const val = payload[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      return val;
    }
  }
  return undefined;
}

function extractNextPageUrl(payload: Record<string, unknown>, baseUrl: string): string | undefined {
  if (typeof payload["@odata.nextLink"] === "string" && payload["@odata.nextLink"].length > 0) {
    return new URL(payload["@odata.nextLink"], baseUrl).toString();
  }
  if (Array.isArray(payload.links)) {
    const nextLink = (payload.links as Array<{ rel?: unknown; href?: unknown }>).find(
      (link) => link && link.rel === "next" && typeof link.href === "string" && link.href.length > 0,
    );
    if (nextLink && typeof nextLink.href === "string") {
      return new URL(nextLink.href, baseUrl).toString();
    }
  }
  return undefined;
}

export function createRemoteFeatureSource<P extends Record<string, unknown> = Record<string, unknown>>(
  url: string,
  protocol: Exclude<SourceProtocol, "auto" | "geoparquet" | "pmtiles" | "cog" | "memory">,
  transport: HttpTransport,
  options: OpenOptions = {},
): HonuaSource<P> {
  const resolvedUrl = transport.resolveUrl(url);
  const id = options.id ?? (resolvedUrl.split("/").filter(Boolean).pop() || protocol);
  let cachedMetadata: SourceMetadata | undefined;

  const isReadOnlyStatic = protocol === "geojson" || protocol === "stac";
  const capabilities: SourceCapabilities = {
    query: true,
    filter: true,
    spatialFilter: true,
    pagination: true,
    count: true,
    extent: true,
    edit: !isReadOnlyStatic,
    stream: protocol === "honua" || protocol === "grpc" || protocol === "ogc",
    vectorTiles: false,
    rasterTiles: false,
  };

  function buildQueryUrl(query: HonuaQuery): { readonly url: string; readonly pushdown: string[] } {
    const isStaticStacJson = protocol === "stac" && /\.json(?:[?#].*)?$/i.test(resolvedUrl);
    if (protocol === "geojson" || isStaticStacJson) {
      return { url: resolvedUrl, pushdown: [] };
    }

    const pushdown: string[] = [];
    const base = trimTrailingSlashes(resolvedUrl);
    let endpoint = base;
    if (protocol === "ogc" && !/\/items$/i.test(base)) {
      endpoint = `${base}/items`;
    } else if (protocol === "stac" && !/\/items$/i.test(base)) {
      endpoint = `${base}/items`;
    } else if ((protocol === "honua" || protocol === "geoservices" || protocol === "grpc") && !/\/query$/i.test(base)) {
      endpoint = `${base}/query`;
    }

    const parsed = new URL(endpoint);
    if (protocol === "odata") {
      const where = buildWhereClause(query, "sql");
      if (where) {
        parsed.searchParams.set("$filter", where);
        pushdown.push("filter");
      }
      if (query.fields && query.fields.length > 0) {
        parsed.searchParams.set("$select", query.fields.join(","));
        pushdown.push("fields");
      }
      if (query.limit !== undefined) {
        parsed.searchParams.set("$top", String(query.limit));
        pushdown.push("limit");
      }
      if (query.offset !== undefined) {
        parsed.searchParams.set("$skip", String(query.offset));
        pushdown.push("offset");
      }
      return { url: parsed.toString(), pushdown };
    }

    if (protocol === "wfs") {
      parsed.searchParams.set("service", "WFS");
      parsed.searchParams.set("request", "GetFeature");
      parsed.searchParams.set("outputFormat", "application/json");
      if (query.bbox) {
        parsed.searchParams.set("bbox", query.bbox.join(","));
        pushdown.push("bbox");
      }
      const cql = buildWhereClause(query, "cql2");
      if (cql) {
        parsed.searchParams.set("cql_filter", cql);
        pushdown.push("filter");
      }
      if (query.limit !== undefined) {
        parsed.searchParams.set("count", String(query.limit));
        pushdown.push("limit");
      }
      if (query.offset !== undefined) {
        parsed.searchParams.set("startIndex", String(query.offset));
        pushdown.push("offset");
      }
      return { url: parsed.toString(), pushdown };
    }

    // Honua REST / gRPC-HTTP / OGC API / STAC / GeoServices protocol-neutral GeoJSON query
    parsed.searchParams.set("f", "geojson");
    const dialect = protocol === "ogc" || protocol === "stac" ? "cql2" : "sql";
    const where = buildWhereClause(query, dialect);
    if (where) {
      parsed.searchParams.set(dialect === "cql2" ? "filter" : "where", where);
      pushdown.push("filter");
    }
    if (query.bbox) {
      parsed.searchParams.set("bbox", query.bbox.join(","));
      pushdown.push("bbox");
    }
    if (query.fields && query.fields.length > 0) {
      parsed.searchParams.set("fields", query.fields.join(","));
      pushdown.push("fields");
    }
    if (query.limit !== undefined) {
      parsed.searchParams.set("limit", String(query.limit));
      pushdown.push("limit");
    }
    if (query.offset !== undefined) {
      parsed.searchParams.set("offset", String(query.offset));
      pushdown.push("offset");
    }
    if (query.crs !== undefined) {
      parsed.searchParams.set("crs", String(query.crs));
      pushdown.push("crs");
    }
    if (query.includeGeometry === false) {
      parsed.searchParams.set("includeGeometry", "false");
    }
    if (query.intersects) {
      parsed.searchParams.set("intersects", JSON.stringify(query.intersects));
      pushdown.push("intersects");
    }
    if (query.time) {
      const [start, end] = query.time;
      const isoStart = start instanceof Date ? start.toISOString() : start;
      const isoEnd = end instanceof Date ? end.toISOString() : end;
      parsed.searchParams.set("datetime", `${isoStart}/${isoEnd}`);
      pushdown.push("time");
    }
    return { url: parsed.toString(), pushdown };
  }

  return {
    id,
    protocol,
    url: resolvedUrl,

    async inspect(opts) {
      if (!opts?.refresh && cachedMetadata) return cachedMetadata;
      const signal = opts?.signal ?? options.signal;
      if (protocol === "geojson") {
        const res = await this.query({}, { signal });
        cachedMetadata = {
          id,
          protocol,
          url: resolvedUrl,
          crs: "OGC:CRS84",
          bbox: computeFeaturesBBox(res.features) ?? undefined,
          featureCount: res.features.length,
          fields: inferFieldsFromFeatures(res.features),
          capabilities,
        };
        return cachedMetadata;
      }

      const payload = await transport.json<Record<string, unknown>>(resolvedUrl, {
        headers: options.headers,
        signal,
      });
      const rawFields = Array.isArray(payload.fields)
        ? (payload.fields as Array<{ name?: string; type?: string; alias?: string; nullable?: boolean }>)
            .filter((f) => typeof f.name === "string")
            .map((f) => ({
              name: f.name!,
              type: (f.type === "number" || f.type === "boolean" || f.type === "date" || f.type === "string"
                ? f.type
                : "unknown") as SourceField["type"],
              alias: f.alias,
              nullable: f.nullable,
            }))
        : [];
      const bbox =
        Array.isArray(payload.bbox) && payload.bbox.length === 4 ? (payload.bbox as unknown as BBox) : undefined;
      cachedMetadata = {
        id,
        name: typeof payload.name === "string" ? payload.name : typeof payload.title === "string" ? payload.title : id,
        protocol,
        url: resolvedUrl,
        crs: typeof payload.crs === "string" ? payload.crs : "OGC:CRS84",
        bbox,
        fields: rawFields,
        capabilities,
      };
      return cachedMetadata;
    },

    async query(query: HonuaQuery = {}, opts?: { readonly signal?: AbortSignal }): Promise<QueryResult<P>> {
      const start = performance.now();
      const { url: targetUrl, pushdown } = buildQueryUrl(query);
      const payload = await transport.json<Record<string, unknown>>(targetUrl, {
        headers: options.headers,
        signal: opts?.signal ?? options.signal,
      });
      let rawFeatures = extractFeaturesFromPayload<P>(payload);
      if (protocol === "stac" && rawFeatures.length === 0 && Array.isArray(payload.links)) {
        const itemHrefs = (payload.links as Array<{ rel?: unknown; href?: unknown }>)
          .filter((l) => l && l.rel === "item" && typeof l.href === "string")
          .map((l) => new URL(l.href as string, targetUrl).toString());
        if (itemHrefs.length > 0) {
          const items = await Promise.all(
            itemHrefs.map((href) =>
              transport.json<Record<string, unknown>>(href, {
                headers: options.headers,
                signal: opts?.signal ?? options.signal,
              }),
            ),
          );
          rawFeatures = items.flatMap((item) =>
            item && item.type === "Feature"
              ? [item as unknown as Feature<Geometry, P>]
              : extractFeaturesFromPayload<P>(item),
          );
        }
      }
      const shouldFilterLocally =
        protocol === "geojson" || (protocol === "stac" && /\.json(?:[?#].*)?$/i.test(resolvedUrl));
      const applied = shouldFilterLocally
        ? applyQueryInMemory(rawFeatures, query)
        : {
            features: rawFeatures,
            truncated: Boolean(payload.truncated ?? payload.exceededTransferLimit ?? false),
            nextOffset:
              typeof payload.nextOffset === "number"
                ? payload.nextOffset
                : query.limit !== undefined && rawFeatures.length >= query.limit
                  ? (query.offset ?? 0) + rawFeatures.length
                  : undefined,
          };

      return {
        type: "FeatureCollection",
        features: applied.features,
        truncated: applied.truncated,
        ...(applied.nextOffset !== undefined ? { nextOffset: applied.nextOffset } : {}),
        receipt: {
          sourceId: id,
          protocol,
          durationMs: Math.round(performance.now() - start),
          featureCount: applied.features.length,
          truncated: applied.truncated,
          pushdown,
          timestamp: new Date().toISOString(),
        },
      };
    },

    async count(query, opts) {
      const baseQuery: HonuaQuery = { ...query, includeGeometry: false };
      const shouldFilterLocally =
        protocol === "geojson" || (protocol === "stac" && /\.json(?:[?#].*)?$/i.test(resolvedUrl));
      if (shouldFilterLocally) {
        const res = await this.query(baseQuery, opts);
        return res.features.length;
      }

      const signal = opts?.signal ?? options.signal;
      let total = 0;
      let offset = 0;
      let nextUrl: string | undefined;

      while (true) {
        const targetUrl = nextUrl ?? buildQueryUrl(offset > 0 ? { ...baseQuery, offset } : baseQuery).url;
        const payload = await transport.json<Record<string, unknown>>(targetUrl, {
          headers: options.headers,
          signal,
        });
        if (total === 0) {
          const serverTotal = extractServerTotalCount(payload);
          if (serverTotal !== undefined) {
            return serverTotal;
          }
        }
        const features = extractFeaturesFromPayload<P>(payload);
        total += features.length;
        const truncated = Boolean(payload.truncated ?? payload.exceededTransferLimit ?? false);
        const explicitNextOffset = typeof payload.nextOffset === "number" ? payload.nextOffset : undefined;
        const linkNext = extractNextPageUrl(payload, targetUrl);

        if (linkNext && linkNext !== targetUrl) {
          nextUrl = linkNext;
          offset += features.length;
          continue;
        }
        if (!truncated) {
          break;
        }
        const nextOffset = explicitNextOffset ?? offset + features.length;
        if (features.length === 0 || nextOffset <= offset) {
          break;
        }
        nextUrl = undefined;
        offset = nextOffset;
      }

      return total;
    },

    async extent(query, opts) {
      const res = await this.query(query, opts);
      return computeFeaturesBBox(res.features);
    },

    stream(streamOpts?: StreamOptions) {
      if (!capabilities.stream) {
        throw new HonuaCapabilityNotSupportedError("stream", protocol, id);
      }
      return createFeatureStream<P>(id, transport, {
        ...streamOpts,
        url: streamOpts?.url ?? defaultStreamUrl(resolvedUrl, protocol),
      });
    },

    async applyEdits(edits: FeatureEdits<P>, editOpts: EditOptions = {}): Promise<EditResult> {
      if (!capabilities.edit) {
        throw new HonuaCapabilityNotSupportedError("edit", protocol, id);
      }
      // Atomic edits by default across OData, WFS, GeoServices, Honua REST, and gRPC!
      const rollbackOnFailure = editOpts.rollbackOnFailure ?? true;
      const base = trimTrailingSlashes(resolvedUrl);

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...options.headers,
      };
      if (editOpts.idempotencyKey) {
        headers["Idempotency-Key"] = editOpts.idempotencyKey;
      }

      let endpoint: string;
      let body: Record<string, unknown>;

      if (protocol === "odata") {
        endpoint = `${base}/$batch`;
        if (!rollbackOnFailure) {
          headers.Prefer = "odata.continue-on-error";
        }
        body = {
          atomic: rollbackOnFailure,
          rollbackOnFailure,
          adds: edits.adds ?? [],
          updates: edits.updates ?? [],
          deletes: edits.deletes ?? [],
        };
      } else if (protocol === "wfs") {
        endpoint = `${base}/transaction`;
        body = {
          service: "WFS",
          request: "Transaction",
          releaseAction: rollbackOnFailure ? "ALL" : "SOME",
          rollbackOnFailure,
          adds: edits.adds ?? [],
          updates: edits.updates ?? [],
          deletes: edits.deletes ?? [],
        };
      } else if (protocol === "grpc") {
        endpoint = `${base}/honua.v1.FeatureService/ApplyEdits`;
        body = {
          rollbackOnFailure,
          adds: edits.adds ?? [],
          updates: edits.updates ?? [],
          deletes: edits.deletes ?? [],
        };
      } else if (protocol === "geoservices") {
        endpoint = `${base}/applyEdits`;
        body = {
          f: "json",
          rollbackOnFailure,
          adds: edits.adds ?? [],
          updates: edits.updates ?? [],
          deletes: edits.deletes ?? [],
        };
      } else {
        endpoint = `${base}/edits`;
        body = {
          rollbackOnFailure,
          adds: edits.adds ?? [],
          updates: edits.updates ?? [],
          deletes: edits.deletes ?? [],
        };
      }

      const raw = await transport.json<Record<string, unknown>>(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: editOpts.signal ?? options.signal,
        retries: 0,
      });

      if (!raw || typeof raw !== "object") {
        throw new HonuaValidationError("Invalid applyEdits response payload");
      }

      const adds = Array.isArray(raw.adds) ? (raw.adds as EditResult["adds"]) : [];
      const updates = Array.isArray(raw.updates) ? (raw.updates as EditResult["updates"]) : [];
      const deletes = Array.isArray(raw.deletes) ? (raw.deletes as EditResult["deletes"]) : [];
      const committed = typeof raw.committed === "boolean" ? raw.committed : true;

      return {
        rollbackOnFailure,
        committed,
        adds,
        updates,
        deletes,
      };
    },
  };
}
