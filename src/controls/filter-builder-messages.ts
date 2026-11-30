import type { HonuaFilterBuilderOperator } from "./filter-builder-rows.js";
import type {
  HonuaFilterBuilderDistanceUnit,
  HonuaFilterBuilderGeometrySource,
  HonuaFilterBuilderSpatialOperator,
} from "./filter-builder-spatial.js";
import type { HonuaFilterBuilderMatch } from "./filter-builder.js";

/** The parts of a spatial clause its description puts into words. */
export interface HonuaFilterBuilderSpatialWords {
  readonly operator: HonuaFilterBuilderSpatialOperator;
  /** The geometry in words, for example "the selected parcel". */
  readonly geometry: string;
  /** The distance as entered, with its unit, for example "500 ft"; present for `within-distance`. */
  readonly distance?: string;
  /** The distance the clause sends, always in meters, for example "152.4 m"; present for `within-distance`. */
  readonly meters?: string;
}

/** Every string the filter builder shows or announces; assign a partial set through `element.messages`. */
export interface HonuaFilterBuilderMessages {
  readonly formLabel: string;
  readonly noSource: string;
  readonly attributeLegend: string;
  readonly fieldLabel: (rowNumber: number) => string;
  readonly operatorLabel: string;
  readonly valueLabel: string;
  readonly valueHint: string;
  readonly lowerBoundLabel: string;
  readonly upperBoundLabel: string;
  readonly listValuesLabel: string;
  readonly listValuesHint: string;
  readonly chooseValue: string;
  readonly loadingValues: string;
  readonly removeRow: string;
  readonly removeRowLabel: (rowNumber: number) => string;
  readonly addRow: string;
  readonly extentLegend: string;
  readonly extentToggle: string;
  readonly bounds: readonly [west: string, south: string, east: string, north: string];
  readonly timeLegend: string;
  readonly timeFieldLabel: string;
  readonly noTimeRange: string;
  readonly timeStartLabel: string;
  readonly timeEndLabel: string;
  readonly apply: string;
  readonly appliedFilterLabel: string;
  readonly noFilter: string;
  readonly initialStatus: string;
  readonly draftChanged: string;
  readonly counting: string;
  readonly countNotRequested: string;
  readonly matchingRows: (count: number) => string;
  readonly countUnavailable: string;
  readonly notApplied: string;
  readonly operators: Readonly<Record<HonuaFilterBuilderOperator, string>>;
  readonly matchLabel: string;
  readonly matchOptions: Readonly<Record<HonuaFilterBuilderMatch, string>>;
  readonly spatialLegend: string;
  readonly spatialOperatorLabel: (rowNumber: number) => string;
  readonly geometryLabel: string;
  readonly distanceLabel: string;
  readonly unitLabel: string;
  readonly addSpatialRow: string;
  readonly removeSpatialRowLabel: (rowNumber: number) => string;
  readonly noGeometry: string;
  readonly spatialUnsupported: string;
  /** Shown when the server evaluates other spatial relations but does not advertise distance in meters. */
  readonly distanceUnsupported: string;
  readonly spatialOperators: Readonly<Record<HonuaFilterBuilderSpatialOperator, string>>;
  readonly geometrySources: Readonly<Record<HonuaFilterBuilderGeometrySource, string>>;
  readonly distanceUnits: Readonly<Record<HonuaFilterBuilderDistanceUnit, string>>;
  readonly describeSpatial: (words: HonuaFilterBuilderSpatialWords) => string;
}

function describeSpatial({ operator, geometry, distance, meters }: HonuaFilterBuilderSpatialWords): string {
  if (operator === "within-distance") {
    const entered = distance && distance !== meters ? ` (${distance})` : "";
    return meters ? `Within ${meters}${entered} of ${geometry}` : `Within a distance in meters of ${geometry}`;
  }
  return `${operator === "within" ? "Within" : "Intersects"} ${geometry}`;
}

export const FILTER_BUILDER_MESSAGES: HonuaFilterBuilderMessages = Object.freeze({
  formLabel: "Filter rows",
  noSource: "Choose a source to build filters.",
  attributeLegend: "Attribute filters",
  fieldLabel: (rowNumber: number) => `Field ${rowNumber}`,
  operatorLabel: "Operator",
  valueLabel: "Value",
  valueHint:
    "Use true or false for boolean fields, and a timestamp with timezone for date fields. Empty operators ignore this value.",
  lowerBoundLabel: "From",
  upperBoundLabel: "To",
  listValuesLabel: "Values",
  listValuesHint: "One value per line.",
  chooseValue: "Choose a value",
  loadingValues: "Loading values…",
  removeRow: "Remove",
  removeRowLabel: (rowNumber: number) => `Remove filter ${rowNumber}`,
  addRow: "Add filter",
  extentLegend: "Map extent",
  extentToggle: "Limit to WGS84 extent",
  bounds: Object.freeze(["West", "South", "East", "North"]) as HonuaFilterBuilderMessages["bounds"],
  timeLegend: "Time range",
  timeFieldLabel: "Date field",
  noTimeRange: "No time range",
  timeStartLabel: "Start (timestamp with timezone)",
  timeEndLabel: "End (timestamp with timezone)",
  apply: "Apply filters",
  appliedFilterLabel: "Applied CQL2 filter",
  noFilter: "No attribute, extent or time filter applied.",
  initialStatus: "Apply filters to update matching rows.",
  draftChanged: "Draft changed. Apply filters to update matching rows.",
  counting: "Counting matching rows…",
  countNotRequested: "Filters applied. Matching count not requested.",
  matchingRows: (count: number) => `${count} matching ${count === 1 ? "row" : "rows"}`,
  countUnavailable: "Matching count unavailable.",
  notApplied: "Filters were not applied. Check field values, extent bounds and timestamps with timezones.",
  operators: Object.freeze({
    eq: "Equals",
    ne: "Differs from",
    lt: "Less than",
    lte: "At most",
    gt: "Greater than",
    gte: "At least",
    between: "Between",
    in: "Is one of",
    like: "Matches pattern",
    "is-null": "Is empty",
    "is-not-null": "Is not empty",
  }),
  matchLabel: "Combine filters",
  matchOptions: Object.freeze({ all: "Match all filters", any: "Match any filter" }),
  spatialLegend: "Spatial filters",
  spatialOperatorLabel: (rowNumber: number) => `Spatial relation ${rowNumber}`,
  geometryLabel: "Geometry",
  distanceLabel: "Distance",
  unitLabel: "Unit",
  addSpatialRow: "Add spatial filter",
  removeSpatialRowLabel: (rowNumber: number) => `Remove spatial filter ${rowNumber}`,
  noGeometry: "Sketch an area, move the map or select a feature to filter by location.",
  spatialUnsupported: "This server does not advertise CQL2 spatial filtering for this relation, so it was not sent.",
  distanceUnsupported:
    "This server does not advertise distance filtering in meters, so Within distance of is not offered.",
  spatialOperators: Object.freeze({
    intersects: "Intersects",
    within: "Within",
    "within-distance": "Within distance of",
  }),
  geometrySources: Object.freeze({
    sketch: "the sketched area",
    view: "the current map view",
    selection: "the selection",
  }),
  distanceUnits: Object.freeze({ feet: "ft", meters: "m", kilometers: "km", miles: "mi" }),
  describeSpatial,
});
