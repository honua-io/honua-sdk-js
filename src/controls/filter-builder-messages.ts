import type { HonuaFilterBuilderOperator } from "./filter-builder-rows.js";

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
}

export const FILTER_BUILDER_MESSAGES: HonuaFilterBuilderMessages = Object.freeze({
  formLabel: "Filter rows",
  noSource: "Choose a source to build filters.",
  attributeLegend: "Attribute filters (all must match)",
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
});
