/**
 * A protected scene served the way the server's access-envelope contract
 * describes it: discovery and envelope acquisition require the signed-in
 * user's credential, and every scene asset requires a short-lived scene token
 * on the `X-Honua-Token` header.
 *
 * The scene is a nested 3D-Tiles tree — a root tileset with its own content and
 * a style sidecar, and an external child tileset whose glTF carries an external
 * texture — so every asset class Cesium derives from the root resource has to
 * cross the SDK's credential boundary. Control endpoints let the page revoke
 * every issued token (a server-side rotation), shorten `refreshAfter` and
 * expiry, make envelope acquisition fail, or start answering 403, and the routes keep every token they issued so the spec can
 * search every observable surface for it.
 *
 * @module
 */

import { randomBytes } from "node:crypto";

import {
  PROTECTED_SCENE,
  PROTECTED_SCENE_CONTROL,
  PROTECTED_STYLE_COLOR,
  SCENE_ANCHOR,
} from "./cesium-scene-evidence-constants.mjs";
import { buildSolidPng, buildTexturedQuadGlb, buildTriangleGlb, eastNorthUpTransform } from "./cesium-scene-fixture-assets.mjs";

const DEFAULT_ENVELOPE_TIMING = Object.freeze({ refreshAfterMs: 90_000, lifetimeMs: 120_000 });
const SCENE_API_PATH = `/api/scenes/${PROTECTED_SCENE.sceneId}`;
const TILE_BOX = [0, 0, 0, 80, 0, 0, 0, 80, 0, 0, 0, 80];

/**
 * Root geometric error, in metres. Chosen so the default 16 px screen-space
 * error refines the root only when the camera is within roughly 300 m: a far
 * camera loads the root alone, a near camera reaches the nested tileset.
 */
const ROOT_GEOMETRIC_ERROR = 20;

function rootTileset() {
  return {
    asset: { version: "1.1", tilesetVersion: "protected-harbor-1" },
    extras: { honua_style: { encoding: "3d-tiles-styling", version: "1.0", uri: PROTECTED_SCENE.styleSidecar } },
    geometricError: 500,
    root: {
      transform: eastNorthUpTransform({ ...SCENE_ANCHOR, height: 0 }),
      boundingVolume: { box: TILE_BOX },
      geometricError: ROOT_GEOMETRIC_ERROR,
      refine: "ADD",
      content: { uri: PROTECTED_SCENE.rootContent },
      children: [{ boundingVolume: { box: TILE_BOX }, geometricError: 0, content: { uri: PROTECTED_SCENE.nestedTileset } }],
    },
  };
}

function nestedTileset() {
  return {
    asset: { version: "1.1", tilesetVersion: "protected-harbor-district-1" },
    geometricError: ROOT_GEOMETRIC_ERROR,
    root: { boundingVolume: { box: TILE_BOX }, geometricError: 0, refine: "ADD", content: { uri: "textured.glb" } },
  };
}

function styleSidecar() {
  return {
    encoding: "3d-tiles-styling",
    version: "1.0",
    defaultMaterial: { color: PROTECTED_STYLE_COLOR, opacity: 1 },
    style: { color: { conditions: [["true", `color('${PROTECTED_STYLE_COLOR}')`]] } },
  };
}

function protectedAssets() {
  const json = (body) => ({ body: Buffer.from(JSON.stringify(body), "utf8"), type: "application/json; charset=utf-8" });
  return new Map([
    [PROTECTED_SCENE.rootTileset, json(rootTileset())],
    [PROTECTED_SCENE.nestedTileset, json(nestedTileset())],
    [PROTECTED_SCENE.styleSidecar, json(styleSidecar())],
    [PROTECTED_SCENE.rootContent, { body: buildTriangleGlb(), type: "model/gltf-binary" }],
    [PROTECTED_SCENE.nestedContent, { body: buildTexturedQuadGlb("facade.png"), type: "model/gltf-binary" }],
    [PROTECTED_SCENE.nestedTexture, { body: buildSolidPng(64, [230, 120, 40]), type: "image/png" }],
  ]);
}

function sceneResolution(origin) {
  const tilesetUrl = `${origin}${PROTECTED_SCENE.pathPrefix}${PROTECTED_SCENE.rootTileset}`;
  return {
    sceneId: PROTECTED_SCENE.sceneId,
    tilesetUrl,
    servingFormat: "3d-tiles",
    capabilities: ["3d-tiles"],
    auth: { requiresAuthentication: true, schemes: ["Bearer"] },
    accessAffordance: {
      method: "POST",
      path: PROTECTED_SCENE.envelopePath,
      origin,
      pathPrefix: PROTECTED_SCENE.pathPrefix,
      transport: "header",
      headerName: PROTECTED_SCENE.headerName,
    },
    endpoints: [{ kind: "3d-tiles", url: tilesetUrl, format: "3d-tiles", requiresAuthentication: true }],
  };
}

function sceneMetadata(origin) {
  return {
    id: PROTECTED_SCENE.sceneId,
    name: "Protected harbor",
    tileset: { kind: "3d-tiles", url: `${origin}${PROTECTED_SCENE.pathPrefix}${PROTECTED_SCENE.rootTileset}` },
    auth: { requiresAuthentication: true, schemes: ["Bearer"] },
  };
}

function hasUserCredential(request) {
  return request.headers.authorization === `Bearer ${PROTECTED_SCENE.userCredential}`;
}

/** The fixture's token authority and asset server, with the evidence it collected. */
class ProtectedSceneRoutes {
  #assets = protectedAssets();
  #issued = [];
  #valid = new Set();
  #timing = DEFAULT_ENVELOPE_TIMING;
  #failEnvelopes = false;
  #forbidAssets = false;
  #envelopeRequests = [];
  #failedEnvelopeRequests = 0;
  #assetRequests = [];
  #heldRefusals = { count: 0, pending: [] };
  #events = [];

  async handle(exchange) {
    return this.#handleDiscovery(exchange) || this.#handleAsset(exchange) || (await this.#handleControl(exchange));
  }

  evidence() {
    return {
      issuedTokens: [...this.#issued],
      envelopeRequests: [...this.#envelopeRequests],
      failedEnvelopeRequests: this.#failedEnvelopeRequests,
      assetRequests: [...this.#assetRequests],
      events: [...this.#events],
    };
  }

  #issueEnvelope(port) {
    const token = `scene-token-${this.#issued.length + 1}-${randomBytes(12).toString("hex")}`;
    const issuedAt = Date.now();
    this.#issued.push(token);
    this.#valid.add(token);
    return {
      sceneId: PROTECTED_SCENE.sceneId,
      token,
      expiresAt: new Date(issuedAt + this.#timing.lifetimeMs).toISOString(),
      refreshAfter: new Date(issuedAt + this.#timing.refreshAfterMs).toISOString(),
      contractVersion: "2026-08-v1",
      allowedMethods: ["GET", "HEAD"],
      transports: [{ kind: "header", name: PROTECTED_SCENE.headerName, valueTemplate: "{token}", preferred: true }],
      assetScopes: [{ scheme: "http", host: "127.0.0.1", port, pathPrefix: PROTECTED_SCENE.pathPrefix }],
    };
  }

  #handleEnvelope(exchange) {
    if (this.#failEnvelopes) {
      this.#failedEnvelopeRequests += 1;
      exchange.sendJson(503, { error: "envelope service unavailable" });
      return;
    }
    const { request, url } = exchange;
    this.#envelopeRequests.push({ sceneTokenHeader: request.headers[PROTECTED_SCENE.headerName.toLowerCase()] });
    this.#events.push("envelope");
    exchange.sendJson(200, this.#issueEnvelope(Number(url.port)));
  }

  #handleDiscovery(exchange) {
    const { url, request } = exchange;
    const isEnvelope = request.method === "POST" && url.pathname === PROTECTED_SCENE.envelopePath;
    const isDiscovery = url.pathname === SCENE_API_PATH || url.pathname === `${SCENE_API_PATH}/resolve`;
    if (!isEnvelope && !isDiscovery) return false;
    if (!hasUserCredential(request)) exchange.sendJson(401, { error: "authentication required" });
    else if (isEnvelope) this.#handleEnvelope(exchange);
    else if (url.pathname === SCENE_API_PATH) exchange.sendJson(200, sceneMetadata(exchange.origin));
    else exchange.sendJson(200, sceneResolution(exchange.origin));
    return true;
  }

  #handleAsset(exchange) {
    const { url, request } = exchange;
    if (!url.pathname.startsWith(PROTECTED_SCENE.pathPrefix) || url.pathname === PROTECTED_SCENE.envelopePath) return false;
    const path = url.pathname.slice(PROTECTED_SCENE.pathPrefix.length);
    const asset = this.#assets.get(path);
    const token = request.headers[PROTECTED_SCENE.headerName.toLowerCase()];
    const status = !asset ? 404 : !this.#valid.has(token) ? 401 : this.#forbidAssets ? 403 : 200;
    this.#assetRequests.push({
      path,
      status,
      tokenGeneration: this.#issued.indexOf(token) + 1,
      userCredentialSent: request.headers.authorization !== undefined,
    });
    this.#events.push(`asset ${status}`);
    if (status === 200) exchange.send(200, asset.body, asset.type);
    else if (status === 401 && this.#heldRefusals.count > 0) this.#holdRefusal(exchange);
    else exchange.sendJson(status, { error: `asset request refused with ${status}` });
    return true;
  }

  /** Answer held 401s together once the expected number of requests is in flight. */
  #holdRefusal(exchange) {
    const held = this.#heldRefusals;
    held.pending.push(() => exchange.sendJson(401, { error: "asset request refused with 401" }));
    if (held.pending.length < held.count) return;
    const release = held.pending;
    this.#heldRefusals = { count: 0, pending: [] };
    for (const answer of release) answer();
  }

  async #handleControl(exchange) {
    const { pathname } = exchange.url;
    if (!Object.values(PROTECTED_SCENE_CONTROL).includes(pathname)) return false;
    const body = await exchange.readJson();
    if (pathname === PROTECTED_SCENE_CONTROL.revokeIssued) this.#valid.clear();
    if (pathname === PROTECTED_SCENE_CONTROL.envelopeTiming) this.#timing = { ...DEFAULT_ENVELOPE_TIMING, ...body };
    if (pathname === PROTECTED_SCENE_CONTROL.failEnvelopes) this.#failEnvelopes = body.value === true;
    if (pathname === PROTECTED_SCENE_CONTROL.forbidAssets) this.#forbidAssets = body.value === true;
    if (pathname === PROTECTED_SCENE_CONTROL.holdRefusals) this.#heldRefusals = { count: body.count, pending: [] };
    exchange.sendJson(200, { envelopes: this.#issued.length });
    return true;
  }
}

/** Routes plus the evidence they collected: issued tokens, envelope and asset requests. */
export function createProtectedSceneRoutes() {
  return new ProtectedSceneRoutes();
}
