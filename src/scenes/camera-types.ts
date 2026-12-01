/** Renderer-neutral 3D scene camera pose shared by `@honua/sdk-js/scenes` and `@honua/app-platform/scene-workspace`. */
export interface SceneCameraState {
  readonly longitude: number;
  readonly latitude: number;
  readonly height: number;
  readonly heading?: number;
  readonly pitch?: number;
  readonly roll?: number;
}
