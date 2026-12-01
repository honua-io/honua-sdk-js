// Compatibility barrel for Honua custom elements and registration helpers.
//
// Deliberately no module-load auto-registration here (issue #679 PR review):
// this module must stay side-effect-free on import so `../controls/registry.js`
// can dynamically `import()` it for single-tag registration without that
// import silently claiming every tag the kit owns. The blanket
// auto-registration importing `@honua/app-platform/web-components` triggers lives
// in `./index.js`, which is every existing consumer's actual entry point.
export type {} from "./elements/global-types.js";

export { HonuaActionPanelElement } from "./elements/action-panel.js";
export { HonuaBasemapControlElement } from "./elements/basemap-control.js";
export { HonuaBookmarksElement } from "./elements/bookmarks.js";
export { HonuaChartElement } from "./elements/chart.js";
export { HonuaEditorElement } from "./elements/editor.js";
export { HonuaFeatureTableElement } from "./elements/feature-table.js";
export type { HonuaFeatureTableConflictDetail } from "./elements/feature-table.js";
export { HonuaLayerListElement } from "./elements/layer-list.js";
export { HonuaLegendElement } from "./elements/legend.js";
export { HonuaLocateControlElement } from "./elements/locate-control.js";
export { HonuaMapStatusElement } from "./elements/map-status.js";
export { HonuaMapElement } from "./elements/map.js";
export { HonuaMeasureControlElement } from "./elements/measure-control.js";
export { HonuaPrintExportElement, honuaExportKindFromFormat } from "./elements/print-export.js";
export {
  defineHonuaWebComponent,
  defineHonuaWebComponents,
  registerHonuaWebComponents,
} from "./elements/registry.js";
export type { RegisterHonuaWebComponentsOptions } from "./elements/registry.js";
export { HonuaSearchElement } from "./elements/search.js";
export { HonuaSketchControlElement } from "./elements/sketch-control.js";
