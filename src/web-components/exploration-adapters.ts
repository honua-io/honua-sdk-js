/**
 * How each control joins a shared exploration context when it carries an
 * `exploration` attribute: what it publishes, what it follows, and which
 * declarative-interaction event source it offers. `<honua-exploration>`
 * (`./exploration-element.js`) looks the adapter up by tag; nothing here is
 * app code, and no adapter writes to another control.
 *
 * @module
 */

import {
  GEOSERVICES_SPATIAL_REL,
  type QueryFilterExpression,
  type QueryFilterSpatialPredicate,
  queryFilter,
} from "../contract/query-filter.js";
import { geoJsonToGeoServices } from "../core/geoservices-geojson.js";
import { type SpatialFilter, spatialIntersects } from "../core/spatial-filter.js";
import { featureSelectionKey, isSourceQualifiedSelectionTarget } from "../exploration/selection.js";
import {
  type ExplorationViewController,
  type FeatureSelectionTarget,
  type FilterClause,
  type ViewRole,
  isExpressionFilterClause,
} from "../exploration/types.js";
import type { FilterClause as RegistryFilterClause } from "../filter-registry/index.js";
import type { HonuaInteractionEventPayload, HonuaInteractionEventSource } from "../interactions/declarative.js";
import {
  HONUA_CHART_SELECT_EVENT,
  type HonuaChartSelectDetail,
  chartSelectionFilterClause,
} from "./chart-selection.js";
import {
  type HonuaChartStatisticSource,
  type HonuaChartStatisticTarget,
  bindHonuaChartToStatistic,
} from "./chart-statistic.js";
import { bindMapLayerFilters, listenForDetail as listen } from "./exploration-controller-link.js";
import type { HonuaFeatureInspectionController } from "./feature-inspection.js";
import {
  type HonuaFeatureTable,
  filterClauseToExplorationClause,
  linkFeatureTableToExploration,
} from "./feature-table-engine.js";
import type { HonuaIndicatorElement } from "./indicator.js";
import {
  type HonuaPanelStatisticLease,
  type HonuaPanelStatisticSource,
  panelSelectionFilterId,
} from "./panel-statistics.js";
import type { HonuaSketchChangeDetail, HonuaTimeChangeDetail, HonuaWebComponentController } from "./types.js";

/** Releases one control's binding. */
export type HonuaExplorationRelease = () => void;

/** What every adapter is handed besides the element and its view. */
export interface HonuaExplorationBindingScope {
  /** Bind a controller once per context, however many controls share it. */
  linkController(controller: HonuaWebComponentController): HonuaExplorationRelease;
  /** Ask the context to recompile its interactions block (a map became ready, say). */
  refresh(): void;
  /** Join the statistics batch this context shares among the panels over the same source and mode. */
  panelStatistic(source: HonuaPanelStatisticSource): HonuaPanelStatisticLease;
}

/** One control kind's participation in a shared exploration context. */
export interface HonuaExplorationControlAdapter {
  readonly role: ViewRole;
  bind(
    element: HTMLElement,
    view: ExplorationViewController,
    scope: HonuaExplorationBindingScope,
  ): HonuaExplorationRelease;
  /** The `widget:` `selection` source this control offers to an interactions block. */
  readonly selectionSource?: (element: HTMLElement) => HonuaInteractionEventSource;
  /** The `control:` `change` source this control offers to an interactions block. */
  readonly changeSource?: (element: HTMLElement) => HonuaInteractionEventSource;
}

type ControllerHost = HTMLElement & { controller?: HonuaWebComponentController };

function eventSource(type: string, toPayload: (detail: never) => HonuaInteractionEventPayload | undefined) {
  return (element: HTMLElement): HonuaInteractionEventSource =>
    (listener) =>
      listen<never>(element, type, (detail) => {
        const payload = toPayload(detail);
        if (payload) listener(payload);
      });
}

function rootTarget(element: HTMLElement): EventTarget {
  const root = element.getRootNode?.();
  return root && "addEventListener" in root ? root : element;
}

/** Link the element's controller now, or as soon as its map announces one. */
function linkElementController(element: ControllerHost, scope: HonuaExplorationBindingScope): HonuaExplorationRelease {
  let release: HonuaExplorationRelease | undefined;
  let bound = true;
  const attach = (): void => {
    if (!bound || release || !element.controller) return;
    release = scope.linkController(element.controller);
  };
  attach();
  const stopListening = listen(rootTarget(element), "honua-controller-ready", () => queueMicrotask(attach));
  return () => {
    bound = false;
    stopListening();
    release?.();
  };
}

function controllerAdapter(role: ViewRole): HonuaExplorationControlAdapter {
  return { role, bind: (element, _view, scope) => linkElementController(element, scope) };
}

const PRESENTATION_ONLY: HonuaExplorationControlAdapter = { role: "custom", bind: () => () => undefined };

function bindMap(element: HTMLElement, view: ExplorationViewController, scope: HonuaExplorationBindingScope) {
  const releaseController = linkElementController(element, scope);
  const releaseLayers = bindMapLayerFilters(element, view, scope.refresh);
  return () => {
    releaseLayers();
    releaseController();
  };
}

function bindTable(element: HTMLElement, view: ExplorationViewController, scope: HonuaExplorationBindingScope) {
  const table = (element as HTMLElement & { table?: HonuaFeatureTable<Record<string, unknown>> }).table;
  return table ? linkFeatureTableToExploration(table, view) : linkElementController(element, scope);
}

/** The filter id a control publishes under: its element id, or its tag when it has none. */
function filterIdFor(element: HTMLElement): string {
  return element.id || element.localName;
}

type ChartHost = HTMLElement &
  HonuaChartStatisticTarget & {
    selection?: unknown;
    clearSelection?(): void;
    statisticSource?: HonuaChartStatisticSource;
  };

interface ChartFeed {
  /** The id the chart's selection is published under; its own figure leaves that filter out. */
  readonly filterId: string;
  readonly release: HonuaExplorationRelease;
}

/** Feed a chart that names a figure from the shared batch, so it queries its own data. */
function feedChart(chart: ChartHost, scope: HonuaExplorationBindingScope): ChartFeed {
  const source = chart.statisticSource;
  if (!source) return { filterId: filterIdFor(chart), release: () => undefined };
  const lease = scope.panelStatistic(source);
  const options = { id: chart.id || source.figureId, title: source.title, kind: source.kind };
  const stopDrawing = bindHonuaChartToStatistic(chart, lease.statistic, options);
  return {
    filterId: panelSelectionFilterId(source),
    release: () => {
      stopDrawing();
      lease.release();
    },
  };
}

function bindChart(element: HTMLElement, view: ExplorationViewController, scope: HonuaExplorationBindingScope) {
  const chart = element as ChartHost;
  const feed = feedChart(chart, scope);
  const { filterId } = feed;
  const field = element.getAttribute("filter-field");
  const appliesTo = element.getAttribute("filter-sources")?.split(",").filter(Boolean);
  const stopSelect = listen<HonuaChartSelectDetail>(element, HONUA_CHART_SELECT_EVENT, (detail) => {
    if (!field) return;
    if (detail.selected) view.setFilter(filterId, chartSelectionFilterClause(detail, field, appliesTo));
    else if (view.state.filters[filterId]) view.clearFilter(filterId);
  });
  const stopFollow = view.subscribe("filters", (event) => {
    if (field && chart.selection && !event.state.filters[filterId]) chart.clearSelection?.();
  });
  return () => {
    stopSelect();
    stopFollow();
    feed.release();
  };
}

type FilterBuilderHost = HTMLElement & { draft?: { readonly rows: readonly unknown[] } };

/** An area clause as the spatial predicate it stands for, or `undefined` for a relation no predicate matches. */
function areaExpression(area: SpatialFilter): QueryFilterExpression | undefined {
  const relation = area.spatialRel ?? "esriSpatialRelIntersects";
  const predicates = Object.keys(GEOSERVICES_SPATIAL_REL) as QueryFilterSpatialPredicate[];
  const operator = predicates.find((predicate) => GEOSERVICES_SPATIAL_REL[predicate] === relation);
  return operator
    ? { kind: "spatial", operator, geometry: { geometry: area.geometry, geometryType: area.geometryType } }
    : undefined;
}

/** The shared form of one builder clause; an area becomes an expression so the context keeps it. */
function sharedBuilderClause(clause: RegistryFilterClause): FilterClause | undefined {
  const area = clause.field === undefined && !clause.expression ? clause.spatialScope?.filter : undefined;
  const expression = area && areaExpression(area);
  if (!expression) return filterClauseToExplorationClause(clause);
  const scope = clause.sourceScope;
  return { expression, ...(Array.isArray(scope) && scope.length > 0 ? { appliesTo: [...scope] } : {}) };
}

/** Publish the builder's clauses, clear each id in `published` they omit, and return the ids now published. */
function publishClauses(
  view: ExplorationViewController,
  clauses: readonly RegistryFilterClause[],
  published: ReadonlySet<string>,
): ReadonlySet<string> {
  const current = new Set<string>();
  for (const clause of clauses) {
    const shared = sharedBuilderClause(clause);
    if (!shared || clause.enabled === false) continue;
    current.add(clause.id);
    view.setFilter(clause.id, shared);
  }
  for (const id of published) if (!current.has(id)) view.clearFilter(id);
  return current;
}

function bindFilterBuilder(element: HTMLElement, view: ExplorationViewController) {
  const builder = element as FilterBuilderHost;
  let published: ReadonlySet<string> = new Set();
  const stopChange = listen<{ clauses: readonly RegistryFilterClause[] }>(element, "honua-filter-change", (detail) => {
    published = publishClauses(view, detail.clauses, published);
  });
  const stopFollow = view.subscribe("filters", (event) => {
    if (published.size === 0 || [...published].some((id) => event.state.filters[id])) return;
    published = new Set();
    if (builder.draft && builder.draft.rows.length > 0) builder.draft = { ...builder.draft, rows: [] };
  });
  return () => {
    stopChange();
    stopFollow();
  };
}

/** The half-open `[start, end)` window as an expression clause on `field`, in ISO 8601 instants. */
export function timeWindowFilterClause(field: string, window: { start: number; end: number }): FilterClause {
  return {
    expression: queryFilter.and(
      queryFilter.gte(field, new Date(window.start).toISOString()),
      queryFilter.lt(field, new Date(window.end).toISOString()),
    ),
  };
}

type TimeSliderHost = HTMLElement & {
  window?: { start: number; end: number };
  playback?: { scrub(time: number): void };
};

function windowStartValue(clause: FilterClause | undefined): unknown {
  if (clause === undefined) return undefined;
  if (!isExpressionFilterClause(clause)) return Array.isArray(clause.value) ? clause.value[0] : undefined;
  const { expression } = clause;
  const lowerBound = expression.kind === "boolean" ? expression.args[0] : expression;
  return lowerBound?.kind === "comparison" ? lowerBound.right.value : undefined;
}

/** The window start another view wrote into the slider's filter, when it differs from the slider's own. */
function followedStart(slider: TimeSliderHost, clause: FilterClause | undefined): number | undefined {
  const start = windowStartValue(clause);
  const time = typeof start === "string" ? Date.parse(start) : Number.NaN;
  return Number.isFinite(time) && time !== slider.window?.start ? time : undefined;
}

/**
 * The slider owns its filter id: it publishes the window it actually shows,
 * on its own field, keeping any source scope another view gave the clause.
 */
function publishWindow(view: ExplorationViewController, filterId: string, clause: FilterClause): void {
  const current = view.state.filters[filterId];
  const appliesTo = current?.appliesTo;
  const next = appliesTo ? { ...clause, appliesTo } : clause;
  if (JSON.stringify(current) !== JSON.stringify(next)) view.setFilter(filterId, next);
}

function bindTimeSlider(element: HTMLElement, view: ExplorationViewController) {
  const slider = element as TimeSliderHost;
  const field = element.getAttribute("time-field");
  if (!field) return () => undefined;
  const filterId = filterIdFor(element);
  if (slider.window) publishWindow(view, filterId, timeWindowFilterClause(field, slider.window));
  const stopChange = listen<HonuaTimeChangeDetail>(element, "honua-time-change", (detail) =>
    publishWindow(view, filterId, timeWindowFilterClause(field, detail.window)),
  );
  const stopFollow = view.subscribe("filters", (event) => {
    const start = followedStart(slider, event.state.filters[filterId]);
    if (start !== undefined) slider.playback?.scrub(start);
  });
  return () => {
    stopChange();
    stopFollow();
  };
}

function bindSketch(element: HTMLElement, view: ExplorationViewController, scope: HonuaExplorationBindingScope) {
  const releaseController = linkElementController(element, scope);
  const stopSketch = listen<HonuaSketchChangeDetail>(element, "honua-sketch-change", (detail) => {
    const geometry = detail.result ? geoJsonToGeoServices(detail.result.geometry as never, { wkid: 4326 }) : null;
    if (detail.mode === "polygon" && geometry) view.setSpatialFilter(spatialIntersects(geometry as never));
  });
  return () => {
    stopSketch();
    releaseController();
  };
}

function bindIndicator(element: HTMLElement, view: ExplorationViewController, scope: HonuaExplorationBindingScope) {
  return (element as HonuaIndicatorElement).followExploration(view, scope.panelStatistic);
}

type NearbySelect = { result: { layerId: string; featureId?: string | number; title: string } };

function bindNearby(element: HTMLElement, view: ExplorationViewController) {
  return listen<NearbySelect>(element, "honua-nearby-select", ({ result }) => {
    if (result.featureId !== undefined)
      view.select([{ sourceId: result.layerId, id: result.featureId }], { replace: true });
  });
}

type ExtentFollower = HTMLElement & { followExtent?(extent: ExplorationViewController["state"]["extent"]): void };

function bindCoordinateConversion(element: HTMLElement, view: ExplorationViewController) {
  const follower = element as ExtentFollower;
  follower.followExtent?.(view.state.extent);
  return view.subscribe("extent", (event) => follower.followExtent?.(event.state.extent));
}

type SelectionFollower = HTMLElement & {
  followSelection?(selection: readonly FeatureSelectionTarget[]): Promise<void>;
};

function bindTableRecords(element: HTMLElement, view: ExplorationViewController) {
  const follower = element as SelectionFollower;
  void follower.followSelection?.(view.state.selection);
  return view.subscribe("selection", (event) => void follower.followSelection?.(event.state.selection));
}

type InspectionHost = HTMLElement & { inspection?: HonuaFeatureInspectionController<Record<string, unknown>> };

/** Open the first selected feature, unless it is already the one shown; an empty selection closes the details. */
function followInspectionSelection(element: InspectionHost, selection: readonly FeatureSelectionTarget[]): void {
  const inspection = element.inspection;
  if (!inspection) return;
  const target = selection.find(isSourceQualifiedSelectionTarget);
  const snapshot = inspection.snapshot();
  const shown = snapshot.candidates[snapshot.activeIndex]?.target;
  if (!target) {
    if (shown) inspection.close();
    return;
  }
  if (shown && featureSelectionKey(shown) === featureSelectionKey(target)) return;
  void inspection.openFromTableRow({ target }).catch(() => undefined);
}

function bindInspection(element: HTMLElement, view: ExplorationViewController) {
  followInspectionSelection(element, view.state.selection);
  return view.subscribe("selection", (event) => followInspectionSelection(element, event.state.selection));
}

const chartSelection = eventSource(HONUA_CHART_SELECT_EVENT, (detail: HonuaChartSelectDetail) => ({ ...detail }));
const nearbySelection = eventSource("honua-nearby-select", ({ result }: NearbySelect) => ({
  sourceId: result.layerId,
  featureId: result.featureId,
  title: result.title,
}));
const filterChange = eventSource("honua-filter-change", (detail: { cql2: string; clauses: unknown[] }) => ({
  cql2: detail.cql2,
  clauses: detail.clauses,
}));
const timeChange = eventSource("honua-time-change", (detail: HonuaTimeChangeDetail) => ({
  start: new Date(detail.window.start).toISOString(),
  end: new Date(detail.window.end).toISOString(),
  playing: detail.playing,
}));

/** Every control that can carry an `exploration` attribute, by tag. */
export const HONUA_EXPLORATION_CONTROL_ADAPTERS: ReadonlyMap<string, HonuaExplorationControlAdapter> = new Map([
  ["honua-map", { role: "map", bind: bindMap }],
  ["honua-feature-table", { role: "grid", bind: bindTable }],
  ["honua-chart", { role: "chart", bind: bindChart, selectionSource: chartSelection }],
  ["honua-filter-builder", { role: "filter", bind: bindFilterBuilder, changeSource: filterChange }],
  ["honua-time-slider", { role: "filter", bind: bindTimeSlider, changeSource: timeChange }],
  ["honua-sketch-control", { role: "filter", bind: bindSketch }],
  ["honua-nearby", { role: "detail", bind: bindNearby, selectionSource: nearbySelection }],
  ["honua-search", controllerAdapter("custom")],
  ["honua-layer-list", controllerAdapter("custom")],
  ["honua-legend", controllerAdapter("custom")],
  ["honua-bookmarks", controllerAdapter("custom")],
  ["honua-locate-control", controllerAdapter("custom")],
  ["honua-measure-control", controllerAdapter("custom")],
  ["honua-editor", controllerAdapter("detail")],
  ["honua-add-data", controllerAdapter("custom")],
  ["honua-swipe-control", PRESENTATION_ONLY],
  ["honua-indicator", { role: "custom", bind: bindIndicator }],
  ["honua-feature-inspection", { role: "detail", bind: bindInspection }],
  ["honua-coordinate-conversion", { role: "detail", bind: bindCoordinateConversion }],
  ["honua-feature-table-records", { role: "detail", bind: bindTableRecords }],
]);
