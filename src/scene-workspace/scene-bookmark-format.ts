/**
 * Scene bookmark capture and JSON round trip: camera pose, projection, vertical datum and scene time.
 *
 * @experimental Held back from the beta `@honua/app-platform/scene-workspace`
 *   tier while real-Cesium browser fixtures are collected.
 * @module
 */

import type { SceneBookmark, SceneCameraState, SceneStoreState, SceneTimelineState } from "./types.js";

/**
 * Capture a {@link SceneBookmark} from workspace state, preserving camera pose,
 * optional projection/vertical-datum metadata, and current timeline state.
 */
export function captureSceneBookmark(
  state: Pick<SceneStoreState, "camera" | "timeline">,
  options: {
    readonly id: string;
    readonly label: string;
    readonly projection?: string;
    readonly verticalDatum?: string;
  },
): SceneBookmark {
  if (!state.camera) {
    throw new Error("Cannot capture a scene bookmark before a camera position is set.");
  }
  const hasTime = hasTimelineFields(state.timeline);
  return {
    id: options.id,
    label: options.label,
    camera: { ...state.camera },
    ...(options.projection !== undefined ? { projection: options.projection } : {}),
    ...(options.verticalDatum !== undefined ? { verticalDatum: options.verticalDatum } : {}),
    ...(hasTime ? { time: { ...state.timeline } } : {}),
  };
}

/** Serialize a {@link SceneBookmark} (including projection, vertical datum, and time) to JSON. */
export function serializeSceneBookmark(bookmark: SceneBookmark): string {
  return JSON.stringify(bookmark);
}

/** Parse and validate a serialized {@link SceneBookmark} JSON payload for round-trip restoration. */
export function parseSceneBookmark(raw: string | unknown): SceneBookmark {
  const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Scene bookmark payload must be a JSON object.");
  }
  const record = parsed as Record<string, unknown>;
  const id = typeof record.id === "string" && record.id.trim() !== "" ? record.id.trim() : undefined;
  const label = typeof record.label === "string" && record.label.trim() !== "" ? record.label.trim() : undefined;
  if (!id || !label) {
    throw new Error("Scene bookmark requires non-empty id and label.");
  }
  const camera = parseBookmarkCamera(record.camera);
  const projection =
    typeof record.projection === "string" && record.projection.trim() !== "" ? record.projection.trim() : undefined;
  const verticalDatum =
    typeof record.verticalDatum === "string" && record.verticalDatum.trim() !== ""
      ? record.verticalDatum.trim()
      : undefined;
  const time = parseBookmarkTime(record.time);
  return {
    id,
    label,
    camera,
    ...(projection !== undefined ? { projection } : {}),
    ...(verticalDatum !== undefined ? { verticalDatum } : {}),
    ...(time !== undefined ? { time } : {}),
  };
}

function parseBookmarkCamera(raw: unknown): SceneCameraState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Scene bookmark requires a camera object.");
  }
  const cam = raw as Record<string, unknown>;
  if (
    typeof cam.longitude !== "number" ||
    !Number.isFinite(cam.longitude) ||
    typeof cam.latitude !== "number" ||
    !Number.isFinite(cam.latitude) ||
    typeof cam.height !== "number" ||
    !Number.isFinite(cam.height)
  ) {
    throw new Error("Scene bookmark camera requires finite longitude, latitude, and height.");
  }
  const heading = typeof cam.heading === "number" && Number.isFinite(cam.heading) ? cam.heading : undefined;
  const pitch = typeof cam.pitch === "number" && Number.isFinite(cam.pitch) ? cam.pitch : undefined;
  const roll = typeof cam.roll === "number" && Number.isFinite(cam.roll) ? cam.roll : undefined;
  return {
    longitude: cam.longitude,
    latitude: cam.latitude,
    height: cam.height,
    ...(heading !== undefined ? { heading } : {}),
    ...(pitch !== undefined ? { pitch } : {}),
    ...(roll !== undefined ? { roll } : {}),
  };
}

function parseBookmarkTime(raw: unknown): SceneTimelineState | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Scene bookmark time must be an object when present.");
  }
  const t = raw as Record<string, unknown>;
  const time: SceneTimelineState = {
    ...(typeof t.currentTime === "string" ? { currentTime: t.currentTime } : {}),
    ...(typeof t.startTime === "string" ? { startTime: t.startTime } : {}),
    ...(typeof t.endTime === "string" ? { endTime: t.endTime } : {}),
    ...(typeof t.playing === "boolean" ? { playing: t.playing } : {}),
    ...(typeof t.progress === "number" && Number.isFinite(t.progress) ? { progress: t.progress } : {}),
    ...(typeof t.speed === "number" && Number.isFinite(t.speed) ? { speed: t.speed } : {}),
  };
  assertApplicableTime(time);
  return hasTimelineFields(time) ? time : undefined;
}

/** Refuse instants a scene clock cannot take, so a restored bookmark never reports a time it did not set. */
function assertApplicableTime(time: SceneTimelineState): void {
  const instants = { currentTime: time.currentTime, startTime: time.startTime, endTime: time.endTime };
  for (const [field, value] of Object.entries(instants)) {
    if (value !== undefined && Number.isNaN(Date.parse(value))) {
      throw new Error(`Scene bookmark time.${field} must be an ISO 8601 instant.`);
    }
  }
  if (
    time.startTime !== undefined &&
    time.endTime !== undefined &&
    Date.parse(time.startTime) >= Date.parse(time.endTime)
  ) {
    throw new Error("Scene bookmark time.startTime must be before time.endTime.");
  }
}

function hasTimelineFields(timeline: SceneTimelineState): boolean {
  return (
    timeline.currentTime !== undefined ||
    timeline.startTime !== undefined ||
    timeline.endTime !== undefined ||
    timeline.playing !== undefined ||
    timeline.progress !== undefined ||
    timeline.speed !== undefined
  );
}
