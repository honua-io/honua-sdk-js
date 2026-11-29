import { escapeAttribute as attr, escapeHtml } from "./element-utils.js";
import { labelled, options } from "./filter-builder-markup.js";
import type { HonuaFilterBuilderMessages } from "./filter-builder-messages.js";
import {
  FILTER_BUILDER_DISTANCE_UNITS,
  FILTER_BUILDER_GEOMETRY_SOURCES,
  type HonuaFilterBuilderGeometrySource,
  type HonuaFilterBuilderReferences,
  type HonuaFilterBuilderSpatialOperator,
  type HonuaFilterBuilderSpatialRow,
  filterBuilderDistanceMeters,
  filterBuilderSpatialOperatorsFor,
  firstSupportedSpatialRow,
} from "./filter-builder-spatial.js";
import {
  type HonuaFilterBuilderDraft,
  type HonuaFilterBuilderMatch,
  filterBuilderHasRoomForRow,
} from "./filter-builder.js";

/** The clause in words, stating the meters it sends, for example "Within 152.4 m (500 ft) of the selected parcel". */
export function describeFilterBuilderSpatialRow(
  row: HonuaFilterBuilderSpatialRow,
  references: HonuaFilterBuilderReferences | undefined,
  messages: HonuaFilterBuilderMessages,
): string {
  const geometry = references?.[row.geometry]?.label ?? messages.geometrySources[row.geometry];
  const unit = row.unit ?? "meters";
  const words =
    row.operator === "within-distance" && row.distance !== undefined && Number.isFinite(row.distance)
      ? {
          distance: `${row.distance} ${messages.distanceUnits[unit]}`,
          meters: `${filterBuilderDistanceMeters(row.distance, unit)} ${messages.distanceUnits.meters}`,
        }
      : {};
  return messages.describeSpatial({ operator: row.operator, geometry, ...words });
}

function choiceOptions(values: readonly string[], selected: string, label: (value: string) => string): string {
  return options(
    values.map((value) => ({ value, label: label(value) })),
    (value) => value === selected,
  );
}

/** Geometry sources the host currently offers, in a stable order. */
export function offeredGeometrySources(
  references: HonuaFilterBuilderReferences | undefined,
): readonly HonuaFilterBuilderGeometrySource[] {
  return FILTER_BUILDER_GEOMETRY_SOURCES.filter((source) => references?.[source] !== undefined);
}

function distanceMarkup(
  row: HonuaFilterBuilderSpatialRow,
  index: number,
  messages: HonuaFilterBuilderMessages,
): string {
  if (row.operator !== "within-distance") return "";
  const units = choiceOptions(
    FILTER_BUILDER_DISTANCE_UNITS,
    row.unit ?? "meters",
    (unit) => messages.distanceUnits[unit as keyof typeof messages.distanceUnits],
  );
  return (
    labelled(
      messages.distanceLabel,
      `<input data-distance data-focus="distance-${index}" type="number" min="0" step="any" inputmode="decimal" value="${attr(String(row.distance ?? ""))}">`,
    ) + labelled(messages.unitLabel, `<select data-unit data-focus="unit-${index}">${units}</select>`)
  );
}

interface SpatialRowView {
  readonly draft: HonuaFilterBuilderDraft;
  readonly messages: HonuaFilterBuilderMessages;
  readonly operators: readonly HonuaFilterBuilderSpatialOperator[];
}

function spatialRowMarkup(row: HonuaFilterBuilderSpatialRow, index: number, view: SpatialRowView): string {
  const { draft, messages } = view;
  const sources = offeredGeometrySources(draft.references);
  const descriptionId = `spatial-description-${index}`;
  const operators = view.operators.includes(row.operator) ? view.operators : [row.operator, ...view.operators];
  const operatorOptions = choiceOptions(
    operators,
    row.operator,
    (value) => messages.spatialOperators[value as HonuaFilterBuilderSpatialOperator],
  );
  const geometryOptions = choiceOptions(
    sources.includes(row.geometry) ? sources : [row.geometry, ...sources],
    row.geometry,
    (value) =>
      draft.references?.[value as HonuaFilterBuilderGeometrySource]?.label ??
      messages.geometrySources[value as HonuaFilterBuilderGeometrySource],
  );
  return `<div class="row" data-spatial-row>
${labelled(messages.spatialOperatorLabel(index + 1), `<select data-spatial-operator data-focus="spatial-operator-${index}" aria-describedby="${descriptionId}">${operatorOptions}</select>`)}
${labelled(messages.geometryLabel, `<select data-geometry data-focus="geometry-${index}" aria-describedby="${descriptionId}">${geometryOptions}</select>`)}
${distanceMarkup(row, index, messages)}
<button type="button" data-remove-spatial="${index}" data-focus="remove-spatial-${index}" aria-label="${attr(messages.removeSpatialRowLabel(index + 1))}">${escapeHtml(messages.removeRow)}</button>
<p id="${descriptionId}" data-spatial-description>${escapeHtml(describeFilterBuilderSpatialRow(row, draft.references, messages))}</p></div>`;
}

interface SpatialNote {
  readonly text: string;
  /** No spatial clause can be added while this note applies. */
  readonly blocksAdding: boolean;
}

function spatialNote(view: SpatialRowView): SpatialNote | undefined {
  const { draft, messages } = view;
  if (offeredGeometrySources(draft.references).length === 0) return { text: messages.noGeometry, blocksAdding: true };
  if (!newFilterBuilderSpatialRow(draft)) return { text: messages.spatialUnsupported, blocksAdding: true };
  if (!view.operators.includes("within-distance")) return { text: messages.distanceUnsupported, blocksAdding: false };
  return undefined;
}

/** Spatial rows plus the add button, which stays disabled while no geometry or operator is on offer. */
export function filterBuilderSpatialMarkup(
  draft: HonuaFilterBuilderDraft,
  messages: HonuaFilterBuilderMessages,
): string {
  const view: SpatialRowView = { draft, messages, operators: filterBuilderSpatialOperatorsFor(draft.conformsTo) };
  const rows = (draft.spatialRows ?? []).map((row, index) => spatialRowMarkup(row, index, view));
  const note = spatialNote(view);
  const addable = filterBuilderHasRoomForRow(draft) && !note?.blocksAdding;
  return `<fieldset><legend>${escapeHtml(messages.spatialLegend)}</legend>${rows.join("")}
${note ? `<p data-spatial-note>${escapeHtml(note.text)}</p>` : ""}<button type="button" data-add-spatial data-focus="add-spatial" ${addable ? "" : "disabled"}>${escapeHtml(messages.addSpatialRow)}</button></fieldset>`;
}

export function filterBuilderMatchMarkup(match: HonuaFilterBuilderMatch, messages: HonuaFilterBuilderMessages): string {
  const options = choiceOptions(
    ["all", "any"],
    match,
    (value) => messages.matchOptions[value as HonuaFilterBuilderMatch],
  );
  return `<div class="row">${labelled(messages.matchLabel, `<select data-match data-focus="match">${options}</select>`)}</div>`;
}

/** The first operator and geometry on offer, or `undefined` when the draft offers none. */
export function newFilterBuilderSpatialRow(draft: HonuaFilterBuilderDraft): HonuaFilterBuilderSpatialRow | undefined {
  return firstSupportedSpatialRow(draft.references, draft.conformsTo);
}

export function readFilterBuilderSpatialRows(root: ParentNode): readonly HonuaFilterBuilderSpatialRow[] {
  return [...root.querySelectorAll("[data-spatial-row]")].map((row) => {
    const operator = row.querySelector<HTMLSelectElement>("[data-spatial-operator]")!
      .value as HonuaFilterBuilderSpatialOperator;
    const geometry = row.querySelector<HTMLSelectElement>("[data-geometry]")!.value as HonuaFilterBuilderGeometrySource;
    const distance = row.querySelector<HTMLInputElement>("[data-distance]");
    const unit = row.querySelector<HTMLSelectElement>("[data-unit]");
    if (operator !== "within-distance" || !distance || !unit) return { operator, geometry };
    return {
      operator,
      geometry,
      distance: distance.value.trim() ? Number(distance.value) : Number.NaN,
      unit: unit.value as NonNullable<HonuaFilterBuilderSpatialRow["unit"]>,
    };
  });
}

export function readFilterBuilderMatch(root: ParentNode): HonuaFilterBuilderMatch {
  return root.querySelector<HTMLSelectElement>("[data-match]")?.value === "any" ? "any" : "all";
}
