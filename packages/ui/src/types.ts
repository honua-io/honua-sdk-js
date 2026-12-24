import type { FilterExpr, HonuaSource, SourceCapabilities, SourceField, VisualizationPreset } from "@honua/sdk";
import type {
  AlertSeverity,
  GroupSummary,
  InteractionActionType,
  InteractionEventPayload,
  InteractionRule,
  StoredValue,
} from "@honua/sdk/cartography";
import { DEFAULT_CATEGORICAL_PALETTE } from "@honua/sdk/cartography";
import type { LoadMode, LoadedRows, QueryFeature } from "@honua/sdk/query";
import type { BBox, Geometry } from "geojson";

export type { AlertSeverity, InteractionActionType, InteractionEventPayload, InteractionRule };

export type MetricStat = "count" | "sum" | "avg" | "min" | "max";

export interface FilterClause {
  readonly ownerId: string;
  readonly expr: FilterExpr;
  readonly geometry?: Geometry;
  readonly label?: string;
  readonly pinned?: boolean;
}

export interface AlertMessage {
  readonly id: string;
  readonly severity: AlertSeverity;
  readonly title: string;
  readonly detail?: string;
  readonly timestamp: string;
  readonly dismissible: boolean;
  readonly acknowledged?: boolean;
  readonly acknowledgedAt?: string;
}

export interface MapView {
  readonly zoom: number;
  readonly center: readonly [number, number];
  readonly pitch?: number;
  readonly bearing?: number;
}

export interface ViewportState extends MapView {
  readonly bbox: BBox;
}

export interface CameraState {
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly bounds?: BBox;
  readonly duration?: number;
  readonly seq?: number;
}

export interface SwipeState {
  readonly active: boolean;
  readonly beforeLayerId: string;
  readonly afterLayerId: string;
  readonly position: number;
}

export interface StoryState {
  readonly activeIndex: number;
  readonly totalSteps: number;
  readonly title?: string;
}

export interface LegendItem {
  readonly label: string;
  readonly color: string;
  /** What the rows of this category have in the color field. */
  readonly value?: StoredValue;
}

export interface LayerEntry {
  readonly id: string;
  readonly label: string;
  readonly visible: boolean;
  readonly color?: string;
  readonly kind?: "primary" | "overlay" | "context" | "zone";
  readonly features?: readonly QueryFeature[];
  readonly legendItems?: readonly LegendItem[];
  readonly interactive?: boolean;
  readonly showInLegend?: boolean;
  readonly group?: string;
  readonly opacity?: number;
  readonly description?: string;
}

export interface ExplorationSnapshot {
  readonly sourceId: string | null;
  readonly fields: readonly SourceField[];
  readonly allFeatures: readonly QueryFeature[];
  readonly features: readonly QueryFeature[];
  readonly extentFeatures: readonly QueryFeature[];
  readonly filterClauses: Readonly<Record<string, FilterClause>>;
  readonly combinedFilter: FilterExpr | null;
  readonly searchText: string;
  readonly selectedFeature: QueryFeature | null;
  readonly selectedFeatureId: string | null;
  readonly hoveredFeature: QueryFeature | null;
  readonly drawerOpen: boolean;
  readonly viewport: ViewportState | null;
  readonly extent: BBox | null;
  readonly viewportFilter: boolean;
  readonly camera: CameraState | null;
  readonly visualization: VisualizationPreset | null;
  readonly basemap: string;
  /** False until an attribute, a link or the user has named a basemap. A map without one follows the theme. */
  readonly hasChosenBasemap: boolean;
  readonly swipe: SwipeState | null;
  readonly story: StoryState | null;
  readonly layers: readonly LayerEntry[];
  readonly capabilities: SourceCapabilities;
  readonly alerts: readonly AlertMessage[];
  /** True until a source has its first rows. */
  readonly loading: boolean;
  /** True while the rows are read again for a new filter or visible area. They are the earlier ones until then. */
  readonly refreshing: boolean;
  readonly error: string | null;
  /** How much of the Layer the rows here are, or null when there are no rows yet. */
  readonly loadedRows: LoadedRows | null;
  /** Where the whole Layer is, when only a part of it is loaded. */
  readonly layerExtent: BBox | null;
  readonly colorField: string | null;
  readonly categoryColors: Readonly<Record<string, string>>;
  readonly version: number;
}

/** Whether a total is known, still on its way, or could not be read. */
export type ReadingStatus = "ready" | "loading" | "failed";

export interface MetricResult {
  /** The numbers answer the current filters only when this is `ready`. */
  readonly status: ReadingStatus;
  /** Not a number while it is unknown, and when no row has a value to compute it from. */
  readonly value: number;
  readonly baseline: number;
  readonly delta: number;
  readonly deltaPct: number | null;
  readonly count: number;
  readonly totalCount: number;
}

export interface ChartGroupDatum extends GroupSummary {
  readonly share: number;
  readonly color: string;
  readonly active: boolean;
}

export interface ChartGroups {
  readonly status: ReadingStatus;
  readonly groups: readonly ChartGroupDatum[];
}

export interface VisibleFeaturesOptions {
  readonly followExtent?: boolean;
  readonly excludeOwnerId?: string;
  readonly ignoreFilters?: boolean;
}

export interface ExplorationListenerOptions {
  readonly actorId?: string;
  readonly signal?: AbortSignal;
}

export interface MutationOptions {
  readonly actorId?: string;
  readonly label?: string;
  readonly pinned?: boolean;
}

export interface AttachSourceOptions {
  /**
   * How much of the Layer to load. By default a Layer of up to 10,000 rows is loaded whole. Of a larger one the rows
   * in the visible area are loaded, or its first page without a map, and its totals come from server statistics.
   */
  readonly load?: LoadMode;
  readonly baseFilter?: FilterExpr;
  readonly colorField?: string;
  readonly label?: string;
  readonly signal?: AbortSignal;
}

export type RegisteredSourceInput =
  | HonuaSource<any>
  | {
      readonly id?: string;
      readonly features: readonly QueryFeature[];
      readonly fields?: readonly SourceField[];
      readonly capabilities?: Partial<SourceCapabilities>;
      readonly layers?: readonly LayerEntry[];
      readonly colorField?: string;
    };

export const DEFAULT_CAPABILITIES: SourceCapabilities = {
  query: true,
  filter: true,
  spatialFilter: true,
  pagination: true,
  count: true,
  extent: true,
  edit: false,
  stream: false,
  vectorTiles: false,
  rasterTiles: false,
};

export const DEFAULT_CATEGORY_PALETTE = DEFAULT_CATEGORICAL_PALETTE;
