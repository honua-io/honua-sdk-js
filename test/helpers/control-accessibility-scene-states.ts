/** Accessibility-scan mounts for the scene panels, in their default, open, error and empty states. */

import { createSceneStore } from "../../src/scene-workspace/workspace.js";
import type { HonuaSceneBookmarksElement } from "../../src/web-components/scene-bookmarks.js";
import type { HonuaSceneMeasurementElement } from "../../src/web-components/scene-measurement.js";
import { append } from "./control-accessibility-data.js";

type ControlState = "default" | "open" | "error" | "empty";
type Mount = (host: HTMLElement) => Promise<HTMLElement>;

const HARBOUR = { longitude: -157.858, latitude: 21.307, height: 10 };
const PIER = { longitude: -157.848, latitude: 21.307, height: 40 };
const TOWER = { longitude: -157.848, latitude: 21.317 };
const HARBOUR_VIEW = { longitude: -157.858, latitude: 21.307, height: 1200, heading: 30, pitch: -45, roll: 0 };

function sceneMeasurement(state: ControlState): Mount {
  return async (host) => {
    const control = append<HonuaSceneMeasurementElement>(host, "honua-scene-measurement", {
      label: "Measure the scene",
      ...(state === "open" ? { mode: "area" } : {}),
    });
    if (state === "default") control.positions = [HARBOUR, PIER];
    if (state === "open") control.positions = [HARBOUR, PIER, TOWER];
    if (state === "error") control.addViewCentre();
    return control;
  };
}

function sceneBookmarks(state: ControlState): Mount {
  return async (host) => {
    const control = append<HonuaSceneBookmarksElement>(host, "honua-scene-bookmarks", { label: "Saved views" });
    control.store = createSceneStore(state === "error" ? {} : { camera: HARBOUR_VIEW });
    if (state === "error") control.saveView("Harbour");
    if (state === "default" || state === "open") control.saveView("Harbour");
    if (state === "open") control.shadowRoot?.querySelector<HTMLButtonElement>("[part=list] button")?.focus();
    return control;
  };
}

export const SCENE_SCANNED_CONTROLS: Readonly<Record<string, (state: ControlState) => Mount>> = {
  "web-components.scene-measurement": sceneMeasurement,
  "web-components.scene-bookmarks": sceneBookmarks,
};
