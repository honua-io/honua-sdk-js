/**
 * The scene panels for the real-Cesium browser lane, bundled from source by
 * `test/playwright/cesium-scene-analysis-routes.mjs` with CesiumJS left to the
 * page's import map.
 */

import { HonuaSceneBookmarksElement } from "../../src/web-components/scene-bookmarks.js";
import { HonuaSceneMeasurementElement } from "../../src/web-components/scene-measurement.js";

customElements.define("honua-scene-measurement", HonuaSceneMeasurementElement);
customElements.define("honua-scene-bookmarks", HonuaSceneBookmarksElement);
