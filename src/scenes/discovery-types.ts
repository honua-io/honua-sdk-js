import type { QueryMethod } from "../core/types.js";
import type { SceneAccessAffordance } from "./access-session-types.js";
import type { SceneCameraState } from "./camera-types.js";

/** The minimal request executor scene discovery needs (`HonuaClient.pipelineRequestJson`). */
export type SceneDiscoveryRequestExecutor = <T = unknown>(
  ...args: [
    method: QueryMethod,
    path: string,
    init?: { headers?: Record<string, string>; body?: string | null },
    signal?: AbortSignal,
  ]
) => Promise<T>;

/** A 3D bounding volume (horizontal envelope + optional height range). */
export interface SceneExtent3D {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  readonly spatialReference?: number;
}

/** A named camera position (bookmark / initial view). */
export interface SceneViewpoint {
  readonly id: string;
  readonly title: string;
  readonly camera: SceneCameraState;
}

/** Auth requirements advertised by the public scene list, metadata, and resolve routes. */
export interface HonuaSceneAuth {
  readonly requiresAuthentication: boolean;
  readonly schemes: readonly string[];
  readonly policy?: string;
}

/** Serving wire format of a scene endpoint (distinct from semantic content kind). */
export type SceneServingFormat =
  | "3d-tiles"
  | "quantized-mesh"
  | "copc"
  | "gltf"
  | "glb"
  | "i3s"
  | "openusd"
  | "terrain-rgb"
  | "custom";

/** Semantic content kind carried by a scene asset (distinct from serving format). */
export type SceneSemanticContentKind =
  | "mesh"
  | "buildings"
  | "point-cloud"
  | "terrain"
  | "model"
  | "bim"
  | "integrated-mesh"
  | "custom";

/** One render endpoint from the resolve route (`kind` + absolute `url`). */
export interface HonuaSceneEndpoint {
  readonly kind: string;
  readonly url: string;
  readonly mediaType?: string;
  readonly format?: string;
  readonly servingFormat?: string;
  readonly contentKind?: string;
  readonly rangeSupported?: boolean;
  readonly requiresAuthentication: boolean;
}

/** A link relation on scene metadata (`self`, `resolve`, ...). */
export interface HonuaSceneLink {
  readonly rel: string;
  readonly href: string;
  readonly type?: string;
  readonly title?: string;
}

/** The resolve route's runtime contract. */
export interface HonuaSceneResolution {
  readonly sceneId: string;
  readonly tilesetUrl?: string;
  readonly copcUrl?: string;
  readonly terrainUrl?: string;
  readonly servingFormat?: string;
  readonly contentKind?: string;
  readonly accessAffordance?: SceneAccessAffordance;
  readonly endpoints: readonly HonuaSceneEndpoint[];
  readonly capabilities: readonly string[];
  readonly auth: HonuaSceneAuth;
}

/** A discovered Honua 3D scene. */
export interface HonuaScene {
  readonly sceneId: string;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly tilesetUrl?: string;
  readonly copcUrl?: string;
  readonly terrainUrl?: string;
  readonly servingFormat?: string;
  readonly contentKind?: string;
  readonly accessAffordance?: SceneAccessAffordance;
  readonly extent?: SceneExtent3D;
  readonly initialCamera?: SceneCameraState;
  readonly viewpoints: readonly SceneViewpoint[];
  readonly styleExpression?: string;
  readonly edition?: string;
  readonly capabilities: readonly string[];
  readonly auth?: HonuaSceneAuth;
  readonly attribution?: readonly string[];
  readonly updatedAt?: string;
  readonly links?: readonly HonuaSceneLink[];
}
