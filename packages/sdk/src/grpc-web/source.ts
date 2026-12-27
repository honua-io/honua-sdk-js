import { HonuaValidationError } from "../errors.js";
import type { HttpTransport } from "../http.js";
import { layerDescription } from "../layer-description.js";
import { layerAddress } from "../layer.js";
import { createLayerStream } from "../realtime.js";
import { DEFAULT_CAPS } from "../source-capabilities.js";
import type { HonuaSource, OpenOptions } from "../types.js";

export interface GrpcContext {
  readonly layer: NonNullable<ReturnType<typeof layerAddress>>;
  readonly transport: HttpTransport;
  readonly options: OpenOptions;
  readonly id: string;
  readonly signal?: AbortSignal;
  readonly describe: ReturnType<typeof layerDescription>;
  /** The largest page the server gives, once a refusal has shown that there is a limit. */
  readonly pageLimit: { maximum?: number };
}

function grpcReads<P extends Record<string, unknown>>(
  ctx: GrpcContext,
): Pick<HonuaSource<P>, "query" | "count" | "extent"> {
  return {
    async query(query = {}, opts = {}) {
      const { queryFeatures } = await import("./query.js");
      return queryFeatures<P>(query, { ...ctx, signal: opts?.signal });
    },
    async count(query = {}, opts = {}) {
      const { countFeatures } = await import("./query.js");
      return countFeatures(query, { ...ctx, signal: opts?.signal });
    },
    async extent(query = {}, opts = {}) {
      const { featureExtent } = await import("./query.js");
      return featureExtent(query, { ...ctx, signal: opts?.signal });
    },
  };
}

/** Load generated schemas only on first use of the binary transport. */
export function createGrpcSource<P extends Record<string, unknown>>(
  url: string,
  transport: HttpTransport,
  options: OpenOptions,
): HonuaSource<P> {
  const layer = layerAddress(url);
  if (!layer) throw new HonuaValidationError("gRPC-Web requires a service and service layer index");
  const id = options.id ?? layer.id;
  const protocol = "grpc";
  const ctx = { layer, id, transport, options, describe: layerDescription(url, transport, options), pageLimit: {} };
  return {
    id,
    protocol,
    url,
    async inspect(opts) {
      const { sendsChanges } = await import("../server-description.js");
      const access = { transport, headers: options.headers };
      const stream = opts?.stream !== false && (await sendsChanges(layer.baseUrl, access, opts));
      return {
        id,
        protocol,
        url,
        crs: "OGC:CRS84",
        fields: [],
        capabilities: { ...DEFAULT_CAPS, edit: true, stream },
      };
    },
    ...grpcReads<P>(ctx),
    stream: (opts) => createLayerStream<P>({ id, url, headers: options.headers }, transport, opts),
    async applyEdits(edits, opts = {}) {
      const { applyGrpcEdits } = await import("./query.js");
      return applyGrpcEdits<P>(edits, opts, ctx);
    },
  };
}
