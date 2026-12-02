import type { BoxSelectResult, BoxZoomResult } from "../../map/box-select.js";
import type { HonuaAddDataElement } from "../add-data.js";
import type { HonuaChartSelectDetail } from "../chart-selection.js";
import type { HonuaCoordinateConversionElement } from "../coordinate-conversion.js";
import type { HonuaExplorationElement } from "../exploration-element.js";
import type {
  HonuaFeatureEditChangeDetail,
  HonuaFeatureEditCommitDetail,
  HonuaFeatureEditOfflineConflictDetail,
  HonuaFeatureEditorElement,
} from "../feature-editor.js";
import type { HonuaFeatureTableRecordsElement } from "../feature-table-records-element.js";
import type { HonuaIndicatorElement } from "../indicator.js";
import type { HonuaLocatePositionDetail } from "../locate-position.js";
import type {
  HonuaAttributionElement,
  HonuaCompassElement,
  HonuaFullscreenElement,
  HonuaHomeElement,
  HonuaScaleBarElement,
  HonuaZoomElement,
} from "../map-chrome.js";
import type { HonuaMeasurementElement } from "../measurement.js";
import type { HonuaNearbyElement } from "../nearby.js";
import type { HonuaSceneBookmarksElement } from "../scene-bookmarks.js";
import type { HonuaSceneMeasurementElement } from "../scene-measurement.js";
import type { HonuaSunStudyElement } from "../sun-study.js";
import type { HonuaTimeHistogramChangeDetail } from "../time-slider-histogram.js";
import type { HonuaTimeSliderElement } from "../time-slider.js";
import type {
  HonuaActionDetail,
  HonuaBasemapChangeDetail,
  HonuaBookmarkChangeDetail,
  HonuaControllerReadyDetail,
  HonuaEditChangeDetail,
  HonuaExportDetail,
  HonuaFilterChangeDetail,
  HonuaFullscreenChangeDetail,
  HonuaGeocodeSelectDetail,
  HonuaLayerOpacityChangeDetail,
  HonuaLayerOrderChangeDetail,
  HonuaLayerVisibilityChangeDetail,
  HonuaLocateChangeDetail,
  HonuaMapClickDetail,
  HonuaMapErrorDetail,
  HonuaMapHoverDetail,
  HonuaMapReadyDetail,
  HonuaMeasureChangeDetail,
  HonuaSearchDetail,
  HonuaSelectionChangeDetail,
  HonuaSketchChangeDetail,
  HonuaTimeChangeDetail,
  HonuaTimePlaybackChangeDetail,
  HonuaViewportChangeDetail,
} from "../types.js";
import type {
  HonuaAttachmentsElement,
  HonuaDirectionsElement,
  HonuaFeaturePagerElement,
  HonuaScaleRangeElement,
} from "../widget-shell.js";
import type { HonuaActionPanelElement } from "./action-panel.js";
import type { HonuaBasemapControlElement } from "./basemap-control.js";
import type { HonuaBookmarksElement } from "./bookmarks.js";
import type { HonuaBoxCancelDetail, HonuaBoxSelectElement } from "./box-select.js";
import type { HonuaChartElement } from "./chart.js";
import type { HonuaEditorElement } from "./editor.js";
import type { HonuaFeatureTableElement } from "./feature-table.js";
import type { HonuaLayerListElement } from "./layer-list.js";
import type { HonuaLegendElement } from "./legend.js";
import type { HonuaLocateControlElement } from "./locate-control.js";
import type { HonuaMapContextMenuDetail, HonuaMapMoveDetail } from "./map-camera.js";
import type { HonuaMapStatusElement } from "./map-status.js";
import type { HonuaMapElement } from "./map.js";
import type { HonuaMeasureControlElement } from "./measure-control.js";
import type {
  HonuaOverviewMapElement,
  HonuaOverviewNavigateDetail,
  HonuaOverviewToggleDetail,
} from "./overview-map.js";
import type { HonuaPrintExportElement } from "./print-export.js";
import type { HonuaSearchElement } from "./search.js";
import type { HonuaSketchControlElement } from "./sketch-control.js";
import type { HonuaSplitMapElement, HonuaSplitSyncChangeDetail } from "./split-map.js";
import type { HonuaZoomChangeDetail, HonuaZoomSliderElement } from "./zoom-slider.js";

declare global {
  interface HTMLElementTagNameMap {
    "honua-map": HonuaMapElement;
    "honua-layer-list": HonuaLayerListElement;
    "honua-legend": HonuaLegendElement;
    "honua-feature-table": HonuaFeatureTableElement;
    "honua-search": HonuaSearchElement;
    "honua-editor": HonuaEditorElement;
    "honua-feature-editor": HonuaFeatureEditorElement;
    "honua-chart": HonuaChartElement;
    "honua-basemap-control": HonuaBasemapControlElement;
    "honua-bookmarks": HonuaBookmarksElement;
    "honua-locate-control": HonuaLocateControlElement;
    "honua-measure-control": HonuaMeasureControlElement;
    "honua-measurement": HonuaMeasurementElement;
    "honua-time-slider": HonuaTimeSliderElement;
    "honua-sketch-control": HonuaSketchControlElement;
    "honua-print-export": HonuaPrintExportElement;
    "honua-map-status": HonuaMapStatusElement;
    "honua-action-panel": HonuaActionPanelElement;
    "honua-zoom": HonuaZoomElement;
    "honua-home": HonuaHomeElement;
    "honua-scale-bar": HonuaScaleBarElement;
    "honua-compass": HonuaCompassElement;
    "honua-fullscreen": HonuaFullscreenElement;
    "honua-attribution": HonuaAttributionElement;
    "honua-feature-pager": HonuaFeaturePagerElement;
    "honua-attachments": HonuaAttachmentsElement;
    "honua-scale-range": HonuaScaleRangeElement;
    "honua-directions": HonuaDirectionsElement;
    "honua-indicator": HonuaIndicatorElement;
    "honua-nearby": HonuaNearbyElement;
    "honua-coordinate-conversion": HonuaCoordinateConversionElement;
    "honua-feature-table-records": HonuaFeatureTableRecordsElement;
    "honua-add-data": HonuaAddDataElement;
    "honua-sun-study": HonuaSunStudyElement;
    "honua-scene-measurement": HonuaSceneMeasurementElement;
    "honua-scene-bookmarks": HonuaSceneBookmarksElement;
    "honua-exploration": HonuaExplorationElement;
    "honua-overview-map": HonuaOverviewMapElement;
    "honua-zoom-slider": HonuaZoomSliderElement;
    "honua-box-select": HonuaBoxSelectElement;
    "honua-split-map": HonuaSplitMapElement;
  }

  interface HTMLElementEventMap {
    "honua-controller-ready": CustomEvent<HonuaControllerReadyDetail>;
    "honua-chart-select": CustomEvent<HonuaChartSelectDetail>;
    "honua-map-ready": CustomEvent<HonuaMapReadyDetail>;
    "honua-map-error": CustomEvent<HonuaMapErrorDetail>;
    "honua-map-click": CustomEvent<HonuaMapClickDetail>;
    "honua-map-hover": CustomEvent<HonuaMapHoverDetail>;
    "honua-map-move": CustomEvent<HonuaMapMoveDetail>;
    "honua-map-moveend": CustomEvent<HonuaMapMoveDetail>;
    "honua-map-zoom": CustomEvent<HonuaMapMoveDetail>;
    "honua-map-zoomend": CustomEvent<HonuaMapMoveDetail>;
    "honua-map-contextmenu": CustomEvent<HonuaMapContextMenuDetail>;
    "honua-layer-visibility-change": CustomEvent<HonuaLayerVisibilityChangeDetail>;
    "honua-layer-opacity-change": CustomEvent<HonuaLayerOpacityChangeDetail>;
    "honua-layer-order-change": CustomEvent<HonuaLayerOrderChangeDetail>;
    "honua-geocode-select": CustomEvent<HonuaGeocodeSelectDetail>;
    "honua-selection-change": CustomEvent<HonuaSelectionChangeDetail>;
    "honua-viewport-change": CustomEvent<HonuaViewportChangeDetail>;
    "honua-filter-change": CustomEvent<HonuaFilterChangeDetail>;
    "honua-search": CustomEvent<HonuaSearchDetail>;
    "honua-edit-change": CustomEvent<HonuaEditChangeDetail>;
    "honua-feature-edit-change": CustomEvent<HonuaFeatureEditChangeDetail>;
    "honua-feature-edit-commit": CustomEvent<HonuaFeatureEditCommitDetail>;
    "honua-feature-edit-offline-conflict": CustomEvent<HonuaFeatureEditOfflineConflictDetail>;
    "honua-basemap-change": CustomEvent<HonuaBasemapChangeDetail>;
    "honua-bookmark-change": CustomEvent<HonuaBookmarkChangeDetail>;
    "honua-locate-change": CustomEvent<HonuaLocateChangeDetail>;
    "honua-locate-position": CustomEvent<HonuaLocatePositionDetail>;
    "honua-measure-change": CustomEvent<HonuaMeasureChangeDetail>;
    "honua-time-change": CustomEvent<HonuaTimeChangeDetail>;
    "honua-time-playback-change": CustomEvent<HonuaTimePlaybackChangeDetail>;
    "honua-time-histogram-change": CustomEvent<HonuaTimeHistogramChangeDetail>;
    "honua-sketch-change": CustomEvent<HonuaSketchChangeDetail>;
    "honua-export": CustomEvent<HonuaExportDetail>;
    "honua-fullscreen-change": CustomEvent<HonuaFullscreenChangeDetail>;
    "honua-action": CustomEvent<HonuaActionDetail>;
    "honua-overview-navigate": CustomEvent<HonuaOverviewNavigateDetail>;
    "honua-overview-toggle": CustomEvent<HonuaOverviewToggleDetail>;
    "honua-zoom-change": CustomEvent<HonuaZoomChangeDetail>;
    "honua-box-select": CustomEvent<BoxSelectResult>;
    "honua-box-zoom": CustomEvent<BoxZoomResult>;
    "honua-box-cancel": CustomEvent<HonuaBoxCancelDetail>;
    "honua-split-sync-change": CustomEvent<HonuaSplitSyncChangeDetail>;
  }
}
