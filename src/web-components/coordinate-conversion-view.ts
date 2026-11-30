/**
 * Markup and text of `<honua-coordinate-conversion>`. The shell (form and
 * output region) is written once per label or system change; a conversion
 * only rewrites the output parts, so typing and focus are never disturbed.
 *
 * @module
 */

import { escapeHtml } from "../controls/element-utils.js";
import { themedCss } from "../controls/theme-tokens.js";
import type { HonuaCoordinateConversionMessages } from "../coordinates/conversion-panel.js";
import type { HonuaCoordinateConversionResult } from "../coordinates/conversion.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";

export interface CoordinateConversionShell {
  readonly label: string;
  readonly inputLabel: string;
  readonly resultLabel: string;
  readonly convert: string;
  readonly copy: string;
  readonly inputValue: string;
}

const STYLES = themedCss`
  :host { display: block; color: var(--honua-ui-fg); font: 14px/1.4 system-ui, sans-serif; }
  section { display: grid; gap: 0.5rem; }
  h3, p { margin: 0; }
  form, .result { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  label { flex-basis: 100%; }
  input, output { font: inherit; font-variant-numeric: tabular-nums; }
  input {
    min-width: 16rem; flex: 1; padding: 4px 8px; color: inherit;
    background: var(--honua-ui-bg); border: 1px solid var(--honua-ui-muted); border-radius: 6px;
  }
  button {
    font: inherit; min-height: 32px; padding-inline: 10px; cursor: pointer; color: inherit;
    background: var(--honua-ui-bg); border: 1px solid var(--honua-ui-muted); border-radius: 6px;
  }
  button:disabled { cursor: not-allowed; opacity: 0.6; }
  input:focus-visible, button:focus-visible { outline: 2px solid var(--honua-ui-accent); outline-offset: 2px; }
  ul { margin: 0; padding-inline-start: 1.25rem; color: var(--honua-ui-fg); }
  [role="alert"] { color: var(--honua-ui-danger); }
`;

export function renderCoordinateConversionShell(root: ShadowRoot, shell: CoordinateConversionShell): void {
  const form = [
    `<form part="form" data-form><label for="coordinate-input">${escapeHtml(shell.inputLabel)}</label>`,
    `<input id="coordinate-input" name="coordinate" data-input autocomplete="off" spellcheck="false" value="${escapeHtml(shell.inputValue)}">`,
    `<button type="submit" data-convert>${escapeHtml(shell.convert)}</button></form>`,
  ];
  const result = [
    `<div class="result" part="result"><span id="coordinate-result-label">${escapeHtml(shell.resultLabel)}</span>`,
    `<output data-output aria-labelledby="coordinate-result-label"></output>`,
    `<button type="button" data-copy disabled>${escapeHtml(shell.copy)}</button></div>`,
    `<p part="status" data-status role="status" aria-live="polite"></p>`,
    `<p part="refusal" data-refusal role="alert"></p><ul part="notes" data-notes></ul>`,
  ];
  const label = escapeHtml(shell.label);
  renderCspSafeShadowHtml(
    root,
    `<style>${STYLES}</style><section part="coordinate-conversion" aria-label="${label}"><h3 part="label">${label}</h3>${form.join("")}${result.join("")}</section>`,
  );
}

/** Rewrite only the output parts for `result`, or the idle text when there is none. */
export function renderCoordinateConversionResult(
  root: ShadowRoot,
  result: HonuaCoordinateConversionResult | undefined,
  messages: HonuaCoordinateConversionMessages,
): void {
  const output = root.querySelector("[data-output]");
  const copy = root.querySelector<HTMLButtonElement>("[data-copy]");
  const status = root.querySelector("[data-status]");
  const refusal = root.querySelector("[data-refusal]");
  const notes = root.querySelector("[data-notes]");
  const converted = result?.status === "converted" ? result : undefined;
  if (output) output.textContent = converted?.text ?? "";
  if (copy) copy.disabled = converted === undefined;
  if (status) status.textContent = result ? "" : (messages.idle ?? "Enter a coordinate or pick a point on the map.");
  if (refusal) {
    refusal.textContent =
      result?.status === "refused" ? (messages.refusal?.(result.code, result.message) ?? result.message) : "";
  }
  if (notes) notes.innerHTML = (converted?.notes ?? []).map((note) => `<li>${escapeHtml(note)}</li>`).join("");
}

export function writeCoordinateConversionStatus(root: ShadowRoot, text: string): void {
  const status = root.querySelector("[data-status]");
  if (status) status.textContent = text;
}
