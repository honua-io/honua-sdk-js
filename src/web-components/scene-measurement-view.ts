/** Markup and text of `<honua-scene-measurement>`. */

import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { SceneAnalysisPosition, SceneMeasurement } from "../scene-workspace/analysis-widgets.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import { formatAreaValue, formatDistanceValue } from "./measurement-units.js";
import { localeNumberFormat } from "./number-format.js";
import type { SceneAreaProblem } from "./scene-measurement-area.js";
import type { HonuaMeasureAreaUnit, HonuaMeasureDistanceUnit } from "./types.js";

export type SceneMeasurementMode = SceneMeasurement["mode"];

/** Replaceable user-visible text. */
export interface HonuaSceneMeasurementMessages {
  readonly label?: string;
  readonly mode?: string;
  readonly distance?: string;
  readonly area?: string;
  readonly height?: string;
  readonly longitude?: string;
  readonly latitude?: string;
  readonly pointHeight?: string;
  readonly addPoint?: string;
  readonly addViewCentre?: string;
  readonly removeLast?: string;
  readonly clear?: string;
  readonly points?: string;
  readonly needsPoints?: (required: number) => string;
  readonly areaProblem?: (problem: SceneAreaProblem) => string;
  /** One entry of the points list. */
  readonly point?: (position: SceneAnalysisPosition) => string;
  readonly result?: (value: string, pointCount: number) => string;
  readonly provenance?: (crs: string, verticalDatum: string) => string;
  readonly heightsMissing?: (missing: number) => string;
  readonly invalidPoint?: string;
  readonly invalidHeight?: string;
  readonly noViewer?: string;
  readonly noGround?: string;
  readonly groundLoading?: string;
}

export interface SceneMeasurementControls {
  readonly form: HTMLFormElement;
  readonly mode: HTMLSelectElement;
  readonly longitude: HTMLInputElement;
  readonly latitude: HTMLInputElement;
  readonly height: HTMLInputElement;
  readonly viewCentre: HTMLButtonElement;
  readonly removeLast: HTMLButtonElement;
  readonly clear: HTMLButtonElement;
  readonly points: HTMLOListElement;
  readonly result: HTMLParagraphElement;
  readonly provenance: HTMLParagraphElement;
  readonly error: HTMLParagraphElement;
}

export interface SceneMeasurementReading {
  readonly mode: SceneMeasurementMode;
  readonly positions: readonly SceneAnalysisPosition[];
  readonly measurement: SceneMeasurement | undefined;
  readonly areaProblem: SceneAreaProblem | undefined;
  readonly unit: HonuaMeasureDistanceUnit;
  readonly areaUnit: HonuaMeasureAreaUnit;
  readonly canPickViewCentre: boolean;
  readonly locale: string | null;
}

/** Fewest positions each mode needs before it reports a value. */
export const SCENE_MEASUREMENT_MINIMUM_POINTS: Readonly<Record<SceneMeasurementMode, number>> = {
  distance: 2,
  area: 3,
  height: 2,
};

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section, form { display: grid; gap: 0.5rem; }
h3, p, ol { margin: 0; }
label { display: grid; gap: 0.25rem; }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
button, input, select { font: inherit; }
`;

function field(name: string, text: string, attributes: string): string {
  return `<label>${escapeHtml(text)}<input part="${name}" type="number" inputmode="decimal" step="any" ${attributes}></label>`;
}

function modeOptions(messages: HonuaSceneMeasurementMessages): string {
  const text: Record<SceneMeasurementMode, string> = {
    distance: messages.distance ?? "Distance",
    area: messages.area ?? "Area",
    height: messages.height ?? "Height difference",
  };
  return (Object.keys(text) as SceneMeasurementMode[])
    .map((mode) => `<option value="${mode}">${escapeHtml(text[mode])}</option>`)
    .join("");
}

/** Render the panel skeleton; values are filled by {@link updateSceneMeasurementPanel}. */
export function renderSceneMeasurementPanel(
  root: ShadowRoot,
  label: string,
  messages: HonuaSceneMeasurementMessages,
): SceneMeasurementControls {
  renderCspSafeShadowHtml(
    root,
    [
      `<style>${STYLES}</style><section part="scene-measurement" aria-label="${escapeHtml(label)}">`,
      `<h3 part="label">${escapeHtml(label)}</h3>`,
      `<label>${escapeHtml(messages.mode ?? "Measure")}<select part="mode">${modeOptions(messages)}</select></label>`,
      `<form part="point-form" novalidate>`,
      field("longitude", messages.longitude ?? "Longitude", 'min="-180" max="180" required'),
      field("latitude", messages.latitude ?? "Latitude", 'min="-90" max="90" required'),
      field("point-height", messages.pointHeight ?? "Height in metres (optional)", ""),
      `<div class="actions"><button type="submit" part="add-point">${escapeHtml(messages.addPoint ?? "Add point")}</button>`,
      `<button type="button" part="view-centre">${escapeHtml(messages.addViewCentre ?? "Add point at view centre")}</button></div></form>`,
      `<div class="actions"><button type="button" part="remove-last">${escapeHtml(messages.removeLast ?? "Remove last point")}</button>`,
      `<button type="button" part="clear">${escapeHtml(messages.clear ?? "Clear")}</button></div>`,
      `<ol part="points" aria-label="${escapeHtml(messages.points ?? "Points")}"></ol>`,
      `<div part="status" role="status" aria-live="polite" aria-atomic="true"><p part="result"></p><p part="provenance"></p></div>`,
      `<p part="error" role="alert"></p></section>`,
    ].join(""),
  );
  return sceneMeasurementControls(root);
}

function sceneMeasurementControls(root: ShadowRoot): SceneMeasurementControls {
  const part = <E extends Element>(name: string) => root.querySelector(`[part=${name}]`) as E;
  return {
    form: part("point-form"),
    mode: part("mode"),
    longitude: part("longitude"),
    latitude: part("latitude"),
    height: part("point-height"),
    viewCentre: part("view-centre"),
    removeLast: part("remove-last"),
    clear: part("clear"),
    points: part("points"),
    result: part("result"),
    provenance: part("provenance"),
    error: part("error"),
  };
}

/**
 * Write the current reading into the rendered controls without replacing them, so focus stays put.
 * Returns the announced result text.
 */
export function updateSceneMeasurementPanel(
  controls: SceneMeasurementControls,
  reading: SceneMeasurementReading,
  messages: HonuaSceneMeasurementMessages,
): string {
  controls.mode.value = reading.mode;
  controls.viewCentre.disabled = !reading.canPickViewCentre;
  controls.viewCentre.title = reading.canPickViewCentre ? "" : (messages.noViewer ?? "Attach a scene viewer first.");
  controls.removeLast.disabled = reading.positions.length === 0;
  controls.clear.disabled = reading.positions.length === 0;
  const number = localeNumberFormat(reading.locale, { maximumFractionDigits: 6 });
  controls.points.replaceChildren(
    ...reading.positions.map((position) => {
      const item = controls.points.ownerDocument.createElement("li");
      item.textContent = messages.point?.(position) ?? positionText(position, number);
      return item;
    }),
  );
  const text = sceneMeasurementText(reading, messages);
  controls.result.textContent = text;
  controls.provenance.textContent = provenanceText(reading, messages);
  controls.provenance.toggleAttribute("data-degraded", reading.measurement?.provenance?.degraded === true);
  return text;
}

const AREA_PROBLEM_TEXT: Readonly<Record<SceneAreaProblem, string>> = {
  "self-intersecting": "The outline crosses itself, so it has no single area.",
  "encloses-pole": "The outline goes round a pole, so its area cannot be measured here.",
};

function positionText(position: SceneAnalysisPosition, number: Intl.NumberFormat): string {
  const height = position.height === undefined ? "no height" : `${number.format(position.height)} m`;
  return `${number.format(position.latitude)}, ${number.format(position.longitude)}, ${height}`;
}

/** The headline result, why an area has none, or how many more points the mode needs. */
function sceneMeasurementText(reading: SceneMeasurementReading, messages: HonuaSceneMeasurementMessages): string {
  const required = SCENE_MEASUREMENT_MINIMUM_POINTS[reading.mode];
  const { measurement, areaProblem } = reading;
  if (areaProblem) return messages.areaProblem?.(areaProblem) ?? AREA_PROBLEM_TEXT[areaProblem];
  if (!measurement || reading.positions.length < required) {
    return messages.needsPoints?.(required) ?? `Add at least ${required} points to measure.`;
  }
  const value = measurementValue(measurement, reading);
  return messages.result?.(value, reading.positions.length) ?? `${value} over ${reading.positions.length} points`;
}

function measurementValue(measurement: SceneMeasurement, reading: SceneMeasurementReading): string {
  if (measurement.mode === "area") return formatAreaValue(measurement.areaSquareMeters ?? 0, reading.areaUnit);
  if (measurement.mode === "height") {
    const delta = measurement.heightDeltaMeters ?? 0;
    return `${delta < 0 ? "−" : "+"}${formatDistanceValue(Math.abs(delta), reading.unit)}`;
  }
  return formatDistanceValue(measurement.lengthMeters, reading.unit);
}

function provenanceText(reading: SceneMeasurementReading, messages: HonuaSceneMeasurementMessages): string {
  const provenance = reading.measurement?.provenance;
  if (!provenance || reading.positions.length < SCENE_MEASUREMENT_MINIMUM_POINTS[reading.mode]) return "";
  const datum = `${provenance.verticalDatum}${provenance.verticalDatumAssumed ? " (assumed)" : ""}`;
  const basis =
    messages.provenance?.(provenance.crs, datum) ?? `Measured in the browser on ${provenance.crs}, heights ${datum}.`;
  const missing = reading.positions.filter((position) => position.height === undefined).length;
  if (missing === 0) return basis;
  const warning =
    messages.heightsMissing?.(missing) ??
    `Not authoritative: ${missing} of the points have no height, so they were measured at 0 m on the ellipsoid.`;
  return `${basis} ${warning}`;
}
