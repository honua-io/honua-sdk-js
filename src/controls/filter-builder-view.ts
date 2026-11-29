import { escapeAttribute as attr, escapeHtml } from "./element-utils.js";
import { labelled, options } from "./filter-builder-markup.js";
import type { HonuaFilterBuilderMessages } from "./filter-builder-messages.js";
import { type HonuaFilterBuilderChoice, filterBuilderOperatorsFor } from "./filter-builder-rows.js";
import {
  filterBuilderMatchMarkup,
  filterBuilderSpatialMarkup,
  readFilterBuilderMatch,
  readFilterBuilderSpatialRows,
} from "./filter-builder-spatial-view.js";
import { filterBuilderHasRoomForRow } from "./filter-builder.js";
import type { HonuaFilterBuilderDraft, HonuaFilterBuilderField, HonuaFilterBuilderRow } from "./filter-builder.js";
import { HOST_TEXT_TOKEN } from "./theme-tokens.js";

export const FILTER_BUILDER_CSS = `
:host { display:block; ${HOST_TEXT_TOKEN} max-inline-size:100%; min-inline-size:0; font:inherit; container-type:inline-size; }
form { display:grid; grid-template-columns:minmax(0,1fr); gap:1em; } fieldset { min-inline-size:0; border:1px solid #9ba6b1; padding:0.75em; }
.row, .bounds { display:flex; flex-wrap:wrap; gap:0.5em; align-items:end; }
label { display:grid; gap:0.25em; min-inline-size:0; max-inline-size:100%; } input, select, textarea, button { font:inherit; min-block-size:44px; box-sizing:border-box; max-inline-size:100%; }
input, select, textarea { min-inline-size:0; inline-size:14em; } input[type="checkbox"] { inline-size:44px; margin:0; } .bounds input { inline-size:7em; } button { padding:0.4em 0.8em; cursor:pointer; }
output, pre { white-space:pre-wrap; overflow-wrap:anywhere; min-inline-size:0; margin:0; }
:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
:host([layout="compact"]) form { gap:0.5em; }
:host([layout="compact"]) fieldset { border:0; padding:0; }
:host([layout="compact"]) .row { gap:0.25em; flex-wrap:nowrap; }
:host([layout="compact"]) .row input, :host([layout="compact"]) .row select, :host([layout="compact"]) .row textarea { inline-size:auto; flex:1 1 6em; }
:host([layout="compact"]) .row label { flex:1 1 6em; }
:host([layout="compact"]) .row .label-text { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
@media (forced-colors: active), (prefers-contrast: more) {
  fieldset, input, select, textarea, pre { border:1px solid CanvasText; }
  button { border:1px solid ButtonText; color:ButtonText; background:ButtonFace; }
  button:disabled { border-color:GrayText; color:GrayText; }
  :focus-visible { outline-color:Highlight; }
}
@container (max-width: 320px) {
  .row, .bounds, :host([layout="compact"]) .row { flex-direction:column; flex-wrap:wrap; align-items:stretch; }
  input, select, textarea, .bounds input, button { inline-size:100%; }
}
`;

/** What the element knows besides the draft: its feedback, its messages and the picklists it has loaded. */
export interface FilterBuilderViewState {
  readonly status: string;
  readonly cql2: string;
  readonly messages: HonuaFilterBuilderMessages;
  readonly picklists: ReadonlyMap<string, readonly HonuaFilterBuilderChoice[]>;
}

function picklistOptions(choices: readonly HonuaFilterBuilderChoice[], selected: readonly string[]): string {
  const known = new Set(choices.map((choice) => choice.value));
  const retained: readonly HonuaFilterBuilderChoice[] = selected
    .filter((value) => value && !known.has(value))
    .map((value) => ({ value }));
  return options(
    [...choices, ...retained].map((choice) => ({ value: choice.value, label: choice.label ?? choice.value })),
    (value) => selected.includes(value),
  );
}

const MIN_VISIBLE_LIST_ROWS = 2;
const MAX_VISIBLE_LIST_ROWS = 6;

/** How one row's value controls render: with a picklist when the field has values to offer. */
interface ValueEditor {
  readonly picklist: readonly HonuaFilterBuilderChoice[] | undefined;
  readonly messages: HonuaFilterBuilderMessages;
}

function boundsMarkup(row: HonuaFilterBuilderRow, index: number, messages: HonuaFilterBuilderMessages): string {
  const [lower = row.value ?? "", upper = ""] = row.values ?? [];
  return (
    labelled(messages.lowerBoundLabel, `<input data-value data-focus="value-${index}" value="${attr(lower)}">`) +
    labelled(messages.upperBoundLabel, `<input data-value-upper data-focus="upper-${index}" value="${attr(upper)}">`)
  );
}

function listMarkup(row: HonuaFilterBuilderRow, index: number, { picklist, messages }: ValueEditor): string {
  const values = row.values ?? (row.value ? [row.value] : []);
  const visibleRows = Math.min(Math.max(picklist?.length ?? 0, MIN_VISIBLE_LIST_ROWS), MAX_VISIBLE_LIST_ROWS);
  const control = picklist
    ? `<select multiple data-values data-focus="values-${index}" size="${visibleRows}">${picklistOptions(picklist, values)}</select>`
    : `<textarea data-values data-focus="values-${index}" rows="${MIN_VISIBLE_LIST_ROWS + 1}" aria-description="${attr(messages.listValuesHint)}">${escapeHtml(values.join("\n"))}</textarea>`;
  return labelled(messages.listValuesLabel, control);
}

function valueMarkup(row: HonuaFilterBuilderRow, index: number, editor: ValueEditor): string {
  if (row.operator === "between") return boundsMarkup(row, index, editor.messages);
  if (row.operator === "in") return listMarkup(row, index, editor);
  const { picklist, messages } = editor;
  const value = row.value ?? "";
  const control = picklist
    ? `<select data-value data-focus="value-${index}"><option value="">${escapeHtml(messages.chooseValue)}</option>${picklistOptions(picklist, [value])}</select>`
    : `<input data-value data-focus="value-${index}" value="${attr(value)}" aria-description="${attr(messages.valueHint)}">`;
  return labelled(messages.valueLabel, control);
}

function picklistFor(field: HonuaFilterBuilderField | undefined, view: FilterBuilderViewState) {
  const choices = field?.domain ?? (field ? view.picklists.get(field.name) : undefined);
  return choices?.length ? choices : undefined;
}

function rowMarkup(
  row: HonuaFilterBuilderRow,
  index: number,
  { fields, view }: { readonly fields: readonly HonuaFilterBuilderField[]; readonly view: FilterBuilderViewState },
): string {
  const { messages } = view;
  const field = fields.find((candidate) => candidate.name === row.field);
  const fieldOptions = options(
    fields.map((entry) => ({ value: entry.name, label: entry.label ?? entry.name })),
    (value) => value === row.field,
  );
  const operators = field ? filterBuilderOperatorsFor(field) : [];
  const operatorOptions = options(
    (operators.includes(row.operator) ? operators : [row.operator, ...operators]).map((value) => ({
      value,
      label: messages.operators[value],
    })),
    (value) => value === row.operator,
  );
  return `<div class="row" data-row>
${labelled(messages.fieldLabel(index + 1), `<select data-field data-focus="field-${index}">${fieldOptions}</select>`)}
${labelled(messages.operatorLabel, `<select data-operator data-focus="operator-${index}">${operatorOptions}</select>`)}
${valueMarkup(row, index, { picklist: picklistFor(field, view), messages })}
<button type="button" data-remove="${index}" data-focus="remove-${index}" aria-label="${attr(messages.removeRowLabel(index + 1))}">${escapeHtml(messages.removeRow)}</button></div>`;
}

/** Internal markup shared by the browser element and its browser fixtures. */
export function filterBuilderMarkup(draft: HonuaFilterBuilderDraft, view: FilterBuilderViewState): string {
  const { messages } = view;
  const bounds = messages.bounds
    .map(
      (label, index) =>
        `<label>${escapeHtml(label)}<input data-bound data-focus="bound-${index}" type="number" step="any" value="${attr(String(draft.extent?.[index] ?? ""))}"></label>`,
    )
    .join("");
  const timeOptions = options(
    [
      { value: "", label: messages.noTimeRange },
      ...draft.fields
        .filter((field) => field.type === "datetime")
        .map((field) => ({ value: field.name, label: field.label ?? field.name })),
    ],
    (value) => value === (draft.time?.field ?? ""),
  );
  const canAddRow = filterBuilderHasRoomForRow(draft);
  return `<form part="root" aria-label="${attr(messages.formLabel)}">
${filterBuilderMatchMarkup(draft.match ?? "all", messages)}
<fieldset><legend>${escapeHtml(messages.attributeLegend)}</legend>${draft.rows.map((row, index) => rowMarkup(row, index, { fields: draft.fields, view })).join("")}
<button type="button" data-add data-focus="add" ${!canAddRow || !draft.fields.length ? "disabled" : ""}>${escapeHtml(messages.addRow)}</button></fieldset>
${filterBuilderSpatialMarkup(draft, messages)}
<fieldset><legend>${escapeHtml(messages.extentLegend)}</legend><label><input data-extent data-focus="extent" type="checkbox" ${draft.extent ? "checked" : ""}>${escapeHtml(messages.extentToggle)}</label><div class="bounds">${bounds}</div></fieldset>
<fieldset><legend>${escapeHtml(messages.timeLegend)}</legend><label>${escapeHtml(messages.timeFieldLabel)}<select data-time-field data-focus="time-field">${timeOptions}</select></label>
<label>${escapeHtml(messages.timeStartLabel)}<input data-start data-focus="start" placeholder="2026-01-01T00:00:00Z" value="${attr(draft.time?.start ?? "")}"></label>
<label>${escapeHtml(messages.timeEndLabel)}<input data-end data-focus="end" placeholder="2026-02-01T00:00:00Z" value="${attr(draft.time?.end ?? "")}"></label></fieldset>
<button type="submit" data-focus="apply">${escapeHtml(messages.apply)}</button><output role="status" aria-live="polite">${escapeHtml(view.status)}</output>
<pre part="cql2" aria-label="${attr(messages.appliedFilterLabel)}">${escapeHtml(view.cql2 || messages.noFilter)}</pre></form>`;
}

function rowValues(row: Element, operator: HonuaFilterBuilderRow["operator"]): readonly string[] | undefined {
  if (operator === "between")
    return [
      row.querySelector<HTMLInputElement>("[data-value]")?.value ?? "",
      row.querySelector<HTMLInputElement>("[data-value-upper]")?.value ?? "",
    ];
  if (operator !== "in") return undefined;
  const control = row.querySelector<HTMLSelectElement | HTMLTextAreaElement>("[data-values]");
  if (!control) return undefined;
  if ("selectedOptions" in control) return [...control.selectedOptions].map((option) => option.value);
  return control.value.split("\n").filter((value) => value.trim() !== "");
}

/** Read edited native form controls while retaining host-owned schema and scope. */
export function readFilterBuilderDraft(root: ShadowRoot, draft: HonuaFilterBuilderDraft): HonuaFilterBuilderDraft {
  const value = (selector: string): string =>
    root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value ?? "";
  const rows = [...root.querySelectorAll("[data-row]")].map((row) => {
    const operator = row.querySelector<HTMLSelectElement>("[data-operator]")!
      .value as HonuaFilterBuilderRow["operator"];
    const values = rowValues(row, operator);
    return {
      field: row.querySelector<HTMLSelectElement>("[data-field]")!.value,
      operator,
      value: row.querySelector<HTMLInputElement>("[data-value]")?.value ?? "",
      ...(values ? { values } : {}),
    };
  });
  const extentEnabled = root.querySelector<HTMLInputElement>("[data-extent]")?.checked;
  const extent = extentEnabled
    ? ([...root.querySelectorAll<HTMLInputElement>("[data-bound]")].map((input) =>
        input.value.trim() ? Number(input.value) : Number.NaN,
      ) as [number, number, number, number])
    : undefined;
  const field = value("[data-time-field]");
  const spatialRows = readFilterBuilderSpatialRows(root);
  const match = readFilterBuilderMatch(root);
  return {
    ...draft,
    rows,
    ...(spatialRows.length || draft.spatialRows ? { spatialRows } : {}),
    ...(match !== "all" || draft.match ? { match } : {}),
    extent,
    time: field ? { field, start: value("[data-start]"), end: value("[data-end]") } : undefined,
  };
}
