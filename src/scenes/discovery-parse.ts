import type { SceneAccessAffordance, SceneAccessCredentialTransport } from "./access-session-types.js";
import type { SceneCameraState } from "./camera-types.js";
import type {
  HonuaScene,
  HonuaSceneAuth,
  HonuaSceneEndpoint,
  HonuaSceneLink,
  HonuaSceneResolution,
  SceneExtent3D,
  SceneViewpoint,
} from "./discovery-types.js";

const EMPTY_TILESET_PATH = "/scenes//";

export function asRecord(raw: unknown, message: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(message);
  return raw as Record<string, unknown>;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function readId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function requireSceneId(record: Record<string, unknown>, message: string): string {
  const sceneId = readId(record.id) ?? readId(record.sceneId) ?? readId(record.scene_id);
  if (!sceneId) throw new Error(message);
  return sceneId;
}

function readFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function isUsableSceneResourceUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed !== "" && !trimmed.includes(EMPTY_TILESET_PATH);
}

function readStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function readAuth(value: unknown): HonuaSceneAuth | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const policy = readText(record.policy);
  return {
    requiresAuthentication: record.requiresAuthentication === true,
    schemes: readStringList(record.schemes) ?? [],
    ...(policy !== undefined ? { policy } : {}),
  };
}

function readEndpoint(value: unknown): HonuaSceneEndpoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const url = readText(record.url) ?? readText(record.href);
  const servingFormat = readText(record.servingFormat) ?? readText(record.serving_format);
  const kind = readText(record.kind) ?? readText(record.type) ?? readText(record.format) ?? servingFormat;
  if (!isUsableSceneResourceUrl(url) || !kind) return undefined;
  const mediaType = readText(record.mediaType);
  const format = readText(record.format);
  const contentKind = readText(record.contentKind) ?? readText(record.content_kind);
  const rangeSupported = typeof record.rangeSupported === "boolean" ? record.rangeSupported : undefined;
  return {
    kind,
    url: url.trim(),
    ...(mediaType !== undefined ? { mediaType } : {}),
    ...(format !== undefined ? { format } : {}),
    ...(servingFormat !== undefined ? { servingFormat } : {}),
    ...(contentKind !== undefined ? { contentKind } : {}),
    ...(rangeSupported !== undefined ? { rangeSupported } : {}),
    requiresAuthentication: record.requiresAuthentication === true,
  };
}

function readAccessAffordance(record: Record<string, unknown>): SceneAccessAffordance | undefined {
  const candidate = record.accessSession ?? record.accessEnvelope ?? record.accessAffordance;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return undefined;
  const obj = candidate as Record<string, unknown>;
  const method = readText(obj.method)?.toUpperCase() ?? "POST";
  const path = readText(obj.path) ?? readText(obj.href) ?? readText(obj.url);
  if (method !== "POST" || !path || path.includes(EMPTY_TILESET_PATH)) return undefined;
  const scope =
    obj.scope && typeof obj.scope === "object" && !Array.isArray(obj.scope)
      ? (obj.scope as Record<string, unknown>)
      : obj;
  const origin = readText(scope.origin);
  const pathPrefix = readText(scope.pathPrefix) ?? readText(scope.path_prefix);
  const rawTransport = readText(scope.transport);
  const transport: SceneAccessCredentialTransport | undefined =
    rawTransport === "header" || rawTransport === "query" ? rawTransport : undefined;
  const headerName = readText(scope.headerName) ?? readText(scope.header_name);
  const queryParam = readText(scope.queryParam) ?? readText(scope.query_param);
  const allowRedirects = typeof scope.allowRedirects === "boolean" ? scope.allowRedirects : undefined;
  return {
    method: "POST",
    path: path.trim(),
    ...(origin !== undefined ? { origin } : {}),
    ...(pathPrefix !== undefined ? { pathPrefix } : {}),
    ...(transport !== undefined ? { transport } : {}),
    ...(headerName !== undefined ? { headerName } : {}),
    ...(queryParam !== undefined ? { queryParam } : {}),
    ...(allowRedirects !== undefined ? { allowRedirects } : {}),
  };
}

function scopeEndpointAffordance(url: string, affordance: SceneAccessAffordance): SceneAccessAffordance | undefined {
  try {
    const asset = new URL(url);
    const acquisition = new URL(affordance.path, asset);
    if (!["http:", "https:"].includes(asset.protocol) || acquisition.origin !== asset.origin) return undefined;
    if (acquisition.username || acquisition.password || asset.username || asset.password) return undefined;
    return {
      method: "POST",
      path: acquisition.href,
      origin: asset.origin,
      pathPrefix: asset.pathname.slice(0, asset.pathname.lastIndexOf("/") + 1),
    };
  } catch {
    return undefined;
  }
}

function readEndpointAccessAffordance(value: unknown): SceneAccessAffordance | undefined {
  if (!Array.isArray(value)) return undefined;
  for (const record of value) {
    if (record?.requiresAuthentication !== true || typeof record.url !== "string") continue;
    const affordance = readAccessAffordance(record);
    if (!affordance) continue;
    const endpoint = scopeEndpointAffordance(record.url, affordance);
    if (endpoint) return endpoint;
  }
  return undefined;
}

function readEndpoints(value: unknown): HonuaSceneEndpoint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const endpoint = readEndpoint(item);
    return endpoint ? [endpoint] : [];
  });
}

function readLinks(value: unknown): HonuaSceneLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: HonuaSceneLink[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const rel = readText(record.rel);
    const href = readText(record.href);
    if (!rel || !href) continue;
    const type = readText(record.type);
    const title = readText(record.title);
    links.push({ rel, href, ...(type !== undefined ? { type } : {}), ...(title !== undefined ? { title } : {}) });
  }
  return links;
}

function readTilesetUrl(record: Record<string, unknown>): string | undefined {
  const flat = readText(record.tilesetUrl) ?? readText(record.tileset_url);
  if (isUsableSceneResourceUrl(flat)) return flat.trim();
  const tileset = record.tileset;
  if (!tileset || typeof tileset !== "object" || Array.isArray(tileset)) return undefined;
  const nested = tileset as Record<string, unknown>;
  const url = readText(nested.url) ?? readText(nested.href);
  return isUsableSceneResourceUrl(url) ? url.trim() : undefined;
}

function normalizeCamera(raw: unknown): SceneCameraState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const camera = raw as Record<string, unknown>;
  const longitude = readFinite(camera.longitude);
  const latitude = readFinite(camera.latitude);
  if (longitude === undefined || latitude === undefined) return undefined;
  const height = readFinite(camera.height) ?? 0;
  const heading = readFinite(camera.heading);
  const pitch = readFinite(camera.pitch);
  const roll = readFinite(camera.roll);
  return {
    longitude,
    latitude,
    height,
    ...(heading !== undefined ? { heading } : {}),
    ...(pitch !== undefined ? { pitch } : {}),
    ...(roll !== undefined ? { roll } : {}),
  };
}

function readBounds(raw: unknown): SceneExtent3D | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const bounds = raw as Record<string, unknown>;
  const xmin = readFinite(bounds.west);
  const ymin = readFinite(bounds.south);
  const xmax = readFinite(bounds.east);
  const ymax = readFinite(bounds.north);
  if (xmin === undefined || ymin === undefined || xmax === undefined || ymax === undefined) return undefined;
  return { xmin, ymin, xmax, ymax };
}

function readProtoExtent(raw: unknown): SceneExtent3D | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const nested = record.extent;
  const envelope =
    nested && typeof nested === "object" && !Array.isArray(nested) ? (nested as Record<string, unknown>) : record;
  const xmin = readFinite(envelope.xmin);
  const ymin = readFinite(envelope.ymin);
  const xmax = readFinite(envelope.xmax);
  const ymax = readFinite(envelope.ymax);
  if (xmin === undefined || ymin === undefined || xmax === undefined || ymax === undefined) return undefined;
  const minHeight = readFinite(record.minHeight) ?? readFinite(record.min_height);
  const maxHeight = readFinite(record.maxHeight) ?? readFinite(record.max_height);
  const spatialReference = readFinite(envelope.spatialReference);
  return {
    xmin,
    ymin,
    xmax,
    ymax,
    ...(minHeight !== undefined ? { minHeight } : {}),
    ...(maxHeight !== undefined ? { maxHeight } : {}),
    ...(spatialReference !== undefined ? { spatialReference } : {}),
  };
}

function readViewpoints(value: unknown): SceneViewpoint[] {
  if (!Array.isArray(value)) return [];
  const viewpoints: SceneViewpoint[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = readId(record.id);
    const camera = normalizeCamera(record.camera);
    if (!id || !camera) continue;
    viewpoints.push({ id, title: readText(record.title) ?? id, camera });
  }
  return viewpoints;
}

function readStyleExpression(record: Record<string, unknown>): string | undefined {
  const direct = readText(record.styleExpression);
  if (direct) return direct;
  const style = record.style;
  if (!style || typeof style !== "object" || Array.isArray(style)) return undefined;
  return readText((style as Record<string, unknown>).expression);
}

function findEndpointUrl(
  endpoints: readonly HonuaSceneEndpoint[],
  matcher: (endpoint: HonuaSceneEndpoint) => boolean,
): string | undefined {
  const match = endpoints.find(matcher);
  return match && isUsableSceneResourceUrl(match.url) ? match.url.trim() : undefined;
}

function extractSceneEndpoints(record: Record<string, unknown>, endpoints: readonly HonuaSceneEndpoint[]) {
  const tilesetUrl =
    readTilesetUrl(record) ??
    findEndpointUrl(
      endpoints,
      (e) => e.kind === "3d-tiles" || e.format === "3d-tiles" || e.servingFormat === "3d-tiles",
    );
  const rawCopc = readText(record.copcUrl) ?? readText(record.copc_url);
  const copcUrl =
    (isUsableSceneResourceUrl(rawCopc) ? rawCopc.trim() : undefined) ??
    findEndpointUrl(endpoints, (e) => e.kind === "copc" || e.format === "copc" || e.servingFormat === "copc");
  const rawTerrain = readText(record.terrainUrl) ?? readText(record.terrain_url);
  const terrainUrl =
    (isUsableSceneResourceUrl(rawTerrain) ? rawTerrain.trim() : undefined) ??
    findEndpointUrl(
      endpoints,
      (e) =>
        e.kind === "quantized-mesh" ||
        e.format === "quantized-mesh" ||
        e.servingFormat === "quantized-mesh" ||
        e.contentKind === "terrain",
    );
  const servingFormat =
    readText(record.servingFormat) ?? readText(record.serving_format) ?? endpoints[0]?.servingFormat;
  const contentKind = readText(record.contentKind) ?? readText(record.content_kind) ?? endpoints[0]?.contentKind;
  const accessAffordance = readEndpointAccessAffordance(record.endpoints) ?? readAccessAffordance(record);
  return { tilesetUrl, copcUrl, terrainUrl, servingFormat, contentKind, accessAffordance };
}

function readScene(record: Record<string, unknown>, missingIdMessage: string): HonuaScene {
  const sceneId = requireSceneId(record, missingIdMessage);
  const name = readText(record.name);
  const title = name ?? readText(record.title);
  const description = readText(record.description);
  const endpoints = readEndpoints(record.endpoints);
  const resolved = extractSceneEndpoints(record, endpoints);
  const extent = readBounds(record.bounds) ?? readProtoExtent(record.extent);
  const initialCamera =
    normalizeCamera(record.initialCamera) ?? normalizeCamera(record.initial_camera) ?? normalizeCamera(record.center);
  const styleExpression = readStyleExpression(record);
  const edition = readText(record.edition);
  const auth = readAuth(record.auth);
  const attribution = readStringList(record.attribution);
  const updatedAt = readText(record.updatedAt);
  const links = readLinks(record.links);
  return {
    sceneId,
    ...(name !== undefined ? { name } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(resolved.tilesetUrl !== undefined ? { tilesetUrl: resolved.tilesetUrl } : {}),
    ...(resolved.copcUrl !== undefined ? { copcUrl: resolved.copcUrl } : {}),
    ...(resolved.terrainUrl !== undefined ? { terrainUrl: resolved.terrainUrl } : {}),
    ...(resolved.servingFormat !== undefined ? { servingFormat: resolved.servingFormat } : {}),
    ...(resolved.contentKind !== undefined ? { contentKind: resolved.contentKind } : {}),
    ...(resolved.accessAffordance !== undefined ? { accessAffordance: resolved.accessAffordance } : {}),
    ...(extent ? { extent } : {}),
    ...(initialCamera ? { initialCamera } : {}),
    viewpoints: readViewpoints(record.viewpoints),
    ...(styleExpression !== undefined ? { styleExpression } : {}),
    ...(edition !== undefined ? { edition } : {}),
    capabilities: readStringList(record.capabilities) ?? [],
    ...(auth ? { auth } : {}),
    ...(attribution ? { attribution } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(links ? { links } : {}),
  };
}

function unwrapSceneEnvelope(raw: unknown): Record<string, unknown> {
  const record = asRecord(raw, "Scene response must be a JSON object.");
  const nested = record.scene;
  const hasOwnId = readId(record.id) ?? readId(record.sceneId) ?? readId(record.scene_id);
  if (!hasOwnId && nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return record;
}

export function normalizeSceneSummary(raw: unknown): HonuaScene {
  return readScene(asRecord(raw, "Scene list item must be a JSON object."), "Scene list item is missing an id.");
}

export function normalizeSceneMetadata(raw: unknown): HonuaScene {
  return readScene(unwrapSceneEnvelope(raw), "Scene metadata is missing an id.");
}

export function normalizeScene(raw: unknown): HonuaScene {
  return readScene(unwrapSceneEnvelope(raw), "Scene response is missing an id.");
}

export function normalizeSceneResolution(raw: unknown): HonuaSceneResolution {
  const record = asRecord(raw, "Scene resolution must be a JSON object.");
  const sceneId = requireSceneId(record, "Scene resolution is missing a sceneId.");
  const endpoints = readEndpoints(record.endpoints);
  const resolved = extractSceneEndpoints(record, endpoints);
  const auth = readAuth(record.auth) ?? { requiresAuthentication: false, schemes: [] };
  return {
    sceneId,
    ...(resolved.tilesetUrl !== undefined ? { tilesetUrl: resolved.tilesetUrl } : {}),
    ...(resolved.copcUrl !== undefined ? { copcUrl: resolved.copcUrl } : {}),
    ...(resolved.terrainUrl !== undefined ? { terrainUrl: resolved.terrainUrl } : {}),
    ...(resolved.servingFormat !== undefined ? { servingFormat: resolved.servingFormat } : {}),
    ...(resolved.contentKind !== undefined ? { contentKind: resolved.contentKind } : {}),
    ...(resolved.accessAffordance !== undefined ? { accessAffordance: resolved.accessAffordance } : {}),
    endpoints,
    capabilities: readStringList(record.capabilities) ?? [],
    auth,
  };
}

export function resolveSceneTilesetUrl(scene: HonuaScene): string | undefined {
  return isUsableSceneResourceUrl(scene.tilesetUrl) ? scene.tilesetUrl.trim() : undefined;
}
