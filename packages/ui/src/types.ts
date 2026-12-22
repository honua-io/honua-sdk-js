import type { FilterExpr, HonuaSource, SourceCapabilities, SourceField, VisualizationPreset } from "@honua/sdk";
import type {
  AlertSeverity,
  InteractionActionType,
  InteractionEventPayload,
  InteractionRule,
} from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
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

export interface ViewportState {
  readonly bbox: BBox;
  readonly zoom: number;
  readonly center: readonly [number, number];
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
  readonly value?: string | number;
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
  readonly swipe: SwipeState | null;
  readonly story: StoryState | null;
  readonly layers: readonly LayerEntry[];
  readonly capabilities: SourceCapabilities;
  readonly alerts: readonly AlertMessage[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly colorField: string | null;
  readonly categoryColors: Readonly<Record<string, string>>;
  readonly version: number;
}

export interface MetricResult {
  readonly value: number;
  readonly baseline: number;
  readonly delta: number;
  readonly deltaPct: number | null;
  readonly count: number;
  readonly totalCount: number;
}

export interface ChartGroupDatum {
  readonly category: string;
  readonly value: number;
  readonly count: number;
  readonly share: number;
  readonly color: string;
  readonly active: boolean;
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

export const DEFAULT_CATEGORY_PALETTE: readonly string[] = [
  "#0072b2",
  "#e69f00",
  "#009e73",
  "#cc79a7",
  "#d55e00",
  "#56b4e9",
  "#8c6d1f",
];
