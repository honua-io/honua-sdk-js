import { escapeAttribute as attr, escapeHtml } from "./element-utils.js";

export function options(
  entries: readonly { value: string; label: string }[],
  isSelected: (value: string) => boolean,
): string {
  return entries
    .map(
      ({ value, label }) =>
        `<option value="${attr(value)}" ${isSelected(value) ? "selected" : ""}>${escapeHtml(label)}</option>`,
    )
    .join("");
}

export function labelled(text: string, control: string): string {
  return `<label><span class="label-text">${escapeHtml(text)}</span>${control}</label>`;
}
