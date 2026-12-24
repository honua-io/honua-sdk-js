import type { FilterExpr, SourceCapabilities, SourceField, VisualizationPreset } from "@honua/sdk";
import type { QueryFeature } from "@honua/sdk/query";
import type { RasterBandStats, WidgetAggregationProvider } from "./context-aggregation.js";
import type { CameraState, InteractionRule, LayerEntry, StoryState, SwipeState, ViewportState } from "./types.js";

export interface ContextUiState {
  hoveredFeature: QueryFeature | null;
  viewport: ViewportState | null;
  camera: CameraState | null;
  visualization: VisualizationPreset | null;
  basemap: string;
  hasChosenBasemap: boolean;
  swipe: SwipeState | null;
  story: StoryState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  rasterStats: RasterBandStats | null;
}

export interface ExplorationContextOptions {
  readonly sourceId?: string;
  readonly features?: readonly QueryFeature[];
  readonly fields?: readonly SourceField[];
  readonly capabilities?: Partial<SourceCapabilities>;
  readonly baseFilter?: FilterExpr;
  readonly colorField?: string;
  readonly palette?: readonly string[];
  readonly layers?: readonly LayerEntry[];
  readonly rules?: readonly InteractionRule[];
  readonly captureCacheCapacity?: number;
  readonly visualization?: VisualizationPreset;
  readonly basemap?: string;
  readonly camera?: CameraState;
  readonly viewportFilter?: boolean;
  readonly aggregationProvider?: WidgetAggregationProvider | null;
  readonly rasterStats?: RasterBandStats | null;
}

export const initialState = ({ visualization, basemap, rasterStats }: ExplorationContextOptions): ContextUiState => ({
  hoveredFeature: null,
  viewport: null,
  camera: null,
  visualization: visualization ?? null,
  basemap: basemap ?? "daylight",
  hasChosenBasemap: basemap !== undefined,
  swipe: null,
  story: null,
  loading: false,
  refreshing: false,
  error: null,
  rasterStats: rasterStats ?? null,
});

/** The rows that are shown are about to be replaced, or are not there yet. */
export const isReadingRows = ({ loading, refreshing }: Pick<ContextUiState, "loading" | "refreshing">): boolean =>
  loading || refreshing;
