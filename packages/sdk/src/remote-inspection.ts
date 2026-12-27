import type { BBox } from "geojson";
import { flatBBox } from "./bbox-geometry.js";
import { CRS84, declaredCrs } from "./crs.js";
import { computeFeaturesBBox } from "./filter.js";
import type { HttpTransport } from "./http.js";
import { inferFields } from "./infer-fields.js";
import { layerAddress } from "./layer.js";
import type { OgcExtensions } from "./ogc-extensions.js";
import { mapFieldType } from "./protocols.js";
import { untilCancelled } from "./request-cancel.js";
import { collectionAddress, collectionFields, sendsChanges } from "./server-description.js";
import type { remoteCapabilities } from "./source-capabilities.js";
import type { HonuaSource, SourceField, SourceMetadata, SourceProtocol } from "./types.js";

type Payload = Record<string, unknown>;

export interface InspectedSource {
  readonly base: string;
  readonly id: string;
  readonly protocol: SourceProtocol;
  /** Whether the address is a file and not a service. */
  readonly isStatic: boolean;
  readonly capabilities: ReturnType<typeof remoteCapabilities>;
  readonly query: HonuaSource<any>["query"];
  readonly getJson: (url: string, signal?: AbortSignal) => Promise<{ readonly payload: Payload }>;
  readonly extensions: () => Promise<OgcExtensions>;
  readonly transport: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
}

/** What the reply about a source says, and that reply, which can link to a list of the fields. */
interface Description {
  readonly metadata: SourceMetadata;
  readonly payload?: Payload;
}

const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object");

function withParams(rawUrl: string, params: Record<string, string>): string {
  const parsed = new URL(rawUrl);
  for (const [k, v] of Object.entries(params)) parsed.searchParams.set(k, v);
  return parsed.toString();
}

const isBox = (v: unknown): v is BBox => Array.isArray(v) && (v.length === 4 || v.length === 6);

function parseExtentMetadata(raw: unknown): { readonly bbox?: BBox; readonly crs?: string } {
  if (!isObj(raw)) return {};
  const [bounds] = isObj(raw.spatial) && Array.isArray(raw.spatial.bbox) ? raw.spatial.bbox : [];
  if (Array.isArray(bounds) && bounds.every(Number.isFinite)) {
    if (isBox(bounds)) return { bbox: flatBBox(bounds) };
  }
  const coords = [raw.xmin, raw.ymin, raw.xmax, raw.ymax];
  if (!coords.every(Number.isFinite)) return {};
  const sr = raw.spatialReference as { latestWkid?: unknown; wkid?: unknown } | undefined;
  const w = Number(sr?.latestWkid ?? sr?.wkid);
  if (!Number.isInteger(w) || w <= 0 || w === 4326 || w === 4269) return { bbox: coords as BBox };
  if (w === 3857 || w === 102100 || w === 102113) {
    const deg = 180 / Math.PI;
    return {
      bbox: (coords as number[]).map((v, i) => {
        const r = v / 6378137;
        return (i % 2 ? Math.atan(Math.sinh(r)) : r) * deg;
      }) as BBox,
    };
  }
  return { bbox: coords as BBox, crs: `EPSG:${w}` };
}

const layerFields = (fields: unknown): SourceField[] =>
  (Array.isArray(fields) ? fields : []).flatMap((f: { [Name in keyof SourceField]?: any }) =>
    isStr(f?.name) ? [{ name: f.name, type: mapFieldType(f.type), alias: f.alias, nullable: f.nullable }] : [],
  );

async function readDescription(source: InspectedSource, signal?: AbortSignal): Promise<Description> {
  const { base, id, protocol, capabilities } = source;
  const known = { id, protocol, url: base, crs: CRS84, capabilities: capabilities.caps };
  // An entity set is a data endpoint. Honua Features requires a LayerId filter. WFS describes its layers in XML only.
  if (protocol === "odata" || protocol === "wfs") return { metadata: { ...known, name: id, fields: [] } };
  if (protocol === "geojson") {
    const { features, crs } = await source.query({}, { signal });
    const bbox = computeFeaturesBBox(features) ?? undefined;
    return {
      metadata: { ...known, crs: crs ?? CRS84, bbox, featureCount: features.length, fields: inferFields(features) },
    };
  }
  const address = protocol === "geoservices" ? withParams(base, { f: "json" }) : collectionAddress(base, protocol);
  const { payload } = await source.getJson(address, signal);
  const { crs, name, title } = payload;
  const extent = parseExtentMetadata(payload.extent);
  const bbox = isBox(payload.bbox) ? flatBBox(payload.bbox) : undefined;
  const metadata = {
    ...known,
    capabilities: capabilities.inspect(payload.capabilities),
    name: isStr(name) ? name : isStr(title) ? title : id,
    crs: isStr(crs) ? crs : (source.isStatic && declaredCrs(payload)) || (!bbox && extent.crs) || CRS84,
    bbox: bbox ?? extent.bbox,
    fields: layerFields(payload.fields),
  };
  return { metadata, payload };
}

/** Only an OGC API server has to be asked. While it cannot answer, a query is what tells why. */
async function hasSpatialFilter({ protocol, isStatic, capabilities, extensions }: InspectedSource): Promise<boolean> {
  const isAsked = (protocol === "ogc" || protocol === "stac") && !isStatic;
  if (!isAsked) return capabilities.caps.spatialFilter;
  const { supports } = await extensions();
  return supports("intersects").catch(() => true);
}

/** Tells what a server says about a source. What it cannot say now, about fields or streams, is asked again. */
export function remoteInspection(source: InspectedSource): HonuaSource<any>["inspect"] {
  const { base, protocol, getJson } = source;
  let description: Description | undefined;
  let listed: readonly SourceField[] | undefined;

  return async (opts = {}) => {
    const { refresh, signal } = opts;
    if (refresh || !description) {
      description = await readDescription(source, signal);
      listed = undefined;
    }
    const { metadata, payload } = description;
    const { capabilities } = metadata;
    const linksToFields = protocol === "ogc" && payload && !metadata.fields.length;
    if (linksToFields) listed ??= await collectionFields(payload, base, { getJson, signal });
    else listed = metadata.fields;
    const layer = capabilities.stream && opts.stream !== false && layerAddress(base);
    const stream = layer ? await sendsChanges(layer.baseUrl, source, opts) : false;
    const spatialFilter = await untilCancelled(hasSpatialFilter(source), signal);
    return { ...metadata, fields: listed ?? [], capabilities: { ...capabilities, spatialFilter, stream } };
  };
}
