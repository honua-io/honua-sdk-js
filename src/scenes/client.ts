import type { HonuaClient } from "../core/client.js";
import {
  type CreateProtectedSceneAssetSessionOptions,
  HonuaSceneAccessSessionError,
  type SceneAccessSessionSnapshot,
  type SceneProtectedAssetSession,
  createProtectedSceneAssetSession as createProtectedSceneAssetSessionInternal,
} from "../scene-workspace/scene-access-session.js";
import {
  type HonuaScene,
  type HonuaSceneResolution,
  type SceneDiscoveryRequestExecutor,
  getScene as getSceneInternal,
  listScenes as listScenesInternal,
  resolveScene as resolveSceneInternal,
} from "../scene-workspace/scene-discovery.js";
import { type HonuaOpenedScene, buildOpenedScene } from "./opened-scene.js";

export type { HonuaOpenedScene } from "./opened-scene.js";

/** Structural subset of `HonuaClient` used by `@honua/sdk-js/scenes`. */
export type SceneHonuaClient = Pick<HonuaClient, "pipelineRequestJson">;

/** Client input accepted by scene discovery and session helpers: `HonuaClient` or an executor function. */
export type SceneClientInput = SceneHonuaClient | SceneDiscoveryRequestExecutor;

/** Options for {@link HonuaSceneClient} and {@link createSceneClient}. */
export interface HonuaSceneClientOptions {
  /** Fetch implementation for scene asset requests (defaults to `globalThis.fetch`). */
  readonly fetchFn?: typeof fetch;
  /** Deterministic clock returning epoch milliseconds (defaults to `Date.now`). */
  readonly now?: () => number;
  /** Optional hook notified on credential-free protected session transitions. */
  readonly onSnapshot?: (snapshot: SceneAccessSessionSnapshot) => void;
}

/** Options for {@link HonuaSceneClient.openScene} and {@link openScene}. */
export interface OpenSceneOptions extends HonuaSceneClientOptions {
  /** Caller cancellation signal for scene resolution and initial access acquisition. */
  readonly signal?: AbortSignal;
}

/** Options for {@link createProtectedSceneAssetSession}, accepting either a `HonuaClient` or executor. */
export type CreateSceneAssetSessionOptions = Omit<CreateProtectedSceneAssetSessionOptions, "execute"> &
  (
    | { readonly client: SceneHonuaClient; readonly execute?: never }
    | { readonly execute: SceneDiscoveryRequestExecutor; readonly client?: never }
  );

/** Adapt a `HonuaClient` (or an existing executor) into a {@link SceneDiscoveryRequestExecutor}. */
export function toSceneRequestExecutor(clientOrExecutor: SceneClientInput): SceneDiscoveryRequestExecutor {
  if (typeof clientOrExecutor === "function") {
    return clientOrExecutor;
  }
  return <T = unknown>(...args: Parameters<SceneDiscoveryRequestExecutor>): Promise<T> =>
    clientOrExecutor.pipelineRequestJson<T>(...args);
}

/**
 * Lean, zero-UI client for Honua 3D scene discovery, endpoint resolution, and
 * protected-scene asset sessions.
 */
export class HonuaSceneClient {
  private readonly execute: SceneDiscoveryRequestExecutor;
  private readonly defaults: HonuaSceneClientOptions;

  public constructor(client: SceneClientInput, options: HonuaSceneClientOptions = {}) {
    this.execute = toSceneRequestExecutor(client);
    this.defaults = options;
  }

  /** List available 3D scenes from `GET /api/scenes`. */
  public listScenes(signal?: AbortSignal): Promise<HonuaScene[]> {
    return listScenesInternal(this.execute, signal);
  }

  /** Fetch one scene's metadata from `GET /api/scenes/{sceneId}`. */
  public getScene(sceneId: string, signal?: AbortSignal): Promise<HonuaScene> {
    return getSceneInternal(this.execute, sceneId, signal);
  }

  /** Resolve a scene's runtime endpoints from `GET /api/scenes/{sceneId}/resolve`. */
  public resolveScene(sceneId: string, signal?: AbortSignal): Promise<HonuaSceneResolution> {
    return resolveSceneInternal(this.execute, sceneId, signal);
  }

  /**
   * Resolve a scene and return an opened handle. Automatically acquires and
   * activates a scoped {@link SceneProtectedAssetSession} when the scene
   * requires authentication or advertises an access affordance.
   */
  public async openScene(sceneId: string, options: OpenSceneOptions = {}): Promise<HonuaOpenedScene> {
    const merged = mergeClientOptions(this.defaults, options);
    const resolution = await this.resolveScene(sceneId, options.signal);
    const session = await acquireOptionalSession(resolution, this.execute, merged);
    return buildOpenedScene(resolution, session, merged.fetchFn);
  }

  /** Create a host-bound protected-scene asset session directly from a resolved affordance. */
  public createProtectedAssetSession(
    options: Omit<CreateProtectedSceneAssetSessionOptions, "execute">,
  ): SceneProtectedAssetSession {
    return createProtectedSceneAssetSessionInternal({
      ...this.defaults,
      ...options,
      execute: this.execute,
    });
  }
}

/** Create a lean, zero-UI {@link HonuaSceneClient} wrapping a `HonuaClient`. */
export function createSceneClient(client: SceneClientInput, options: HonuaSceneClientOptions = {}): HonuaSceneClient {
  return new HonuaSceneClient(client, options);
}

/** List available 3D scenes using a `HonuaClient` or request executor. */
export function listScenes(client: SceneClientInput, signal?: AbortSignal): Promise<HonuaScene[]> {
  return listScenesInternal(toSceneRequestExecutor(client), signal);
}

/** Fetch one scene's metadata using a `HonuaClient` or request executor. */
export function getScene(client: SceneClientInput, sceneId: string, signal?: AbortSignal): Promise<HonuaScene> {
  return getSceneInternal(toSceneRequestExecutor(client), sceneId, signal);
}

/** Resolve one scene's runtime endpoints using a `HonuaClient` or request executor. */
export function resolveScene(
  client: SceneClientInput,
  sceneId: string,
  signal?: AbortSignal,
): Promise<HonuaSceneResolution> {
  return resolveSceneInternal(toSceneRequestExecutor(client), sceneId, signal);
}

/** Resolve and open a scene (auto-acquiring protected access when required) using a `HonuaClient`. */
export function openScene(
  client: SceneClientInput,
  sceneId: string,
  options: OpenSceneOptions = {},
): Promise<HonuaOpenedScene> {
  return new HonuaSceneClient(client, options).openScene(sceneId, options);
}

/** Create a host-bound protected-scene asset session accepting either `client` or `execute`. */
export function createProtectedSceneAssetSession(options: CreateSceneAssetSessionOptions): SceneProtectedAssetSession {
  const { client, execute, ...rest } = options;
  const resolvedExecutor = execute ?? toSceneRequestExecutor(client);
  return createProtectedSceneAssetSessionInternal({
    ...rest,
    execute: resolvedExecutor,
  });
}

function mergeClientOptions(base: HonuaSceneClientOptions, override: OpenSceneOptions): OpenSceneOptions {
  return {
    fetchFn: override.fetchFn ?? base.fetchFn,
    now: override.now ?? base.now,
    onSnapshot: override.onSnapshot ?? base.onSnapshot,
    signal: override.signal,
  };
}

async function acquireOptionalSession(
  resolution: HonuaSceneResolution,
  execute: SceneDiscoveryRequestExecutor,
  options: OpenSceneOptions,
): Promise<SceneProtectedAssetSession | undefined> {
  const requiresProtectedAccess = resolution.auth.requiresAuthentication || resolution.accessAffordance !== undefined;
  if (!requiresProtectedAccess) {
    return undefined;
  }
  if (!resolution.accessAffordance) {
    throw new HonuaSceneAccessSessionError(
      "invalid-affordance",
      `Protected scene "${resolution.sceneId}" requires authentication but advertised no access affordance.`,
    );
  }
  const session = createProtectedSceneAssetSessionInternal({
    sceneId: resolution.sceneId,
    affordance: resolution.accessAffordance,
    execute,
    fetchFn: options.fetchFn,
    now: options.now,
    onSnapshot: options.onSnapshot,
  });
  try {
    await session.ensureAccess({ signal: options.signal });
    return session;
  } catch (error) {
    session.dispose();
    throw error;
  }
}
