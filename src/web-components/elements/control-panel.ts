import type { HonuaComponentStatus } from "../types.js";
import { escapeAttribute, escapeHtml, modeLabel } from "./base.js";
import { baseStyles, controlPanelStyles } from "./styles.js";

export interface ControlPanelRenderOptions {
  readonly label: string;
  readonly statusText: string;
  readonly bodyHtml: string;
  readonly extraStyles?: string;
  readonly sectionAttributes?: string;
}

export function renderControlPanelHtml(options: ControlPanelRenderOptions): string {
  const styles = `${baseStyles()}${controlPanelStyles()}${options.extraStyles ?? ""}`;
  const attrs = options.sectionAttributes ?? "";
  return `
    <style>${styles}</style>
    <section class="control-panel" part="panel" aria-label="${escapeHtml(options.label)}"${attrs}>
      <div class="control-panel__bar">
        <h2>${escapeHtml(options.label)}</h2>
        <span>${escapeHtml(options.statusText)}</span>
      </div>
      ${options.bodyHtml}
    </section>
  `;
}

export interface ModeControlPanelOptions<M extends string> {
  readonly label: string;
  readonly modes: readonly M[];
  readonly activeMode: M;
  readonly dataAttribute: string;
  readonly availability: "enabled" | "disabled";
  readonly statusMessages?: Readonly<Partial<Record<HonuaComponentStatus, string>>>;
  readonly actionLabels?: Readonly<Partial<Record<M, string>>>;
  readonly emptyMessage: string;
}

export function renderModeControlPanelHtml<M extends string>(options: ModeControlPanelOptions<M>): string {
  const enabled = options.availability === "enabled";
  const status: HonuaComponentStatus = enabled ? "ready" : "unsupported";
  const disabledAttr = enabled ? "" : ' aria-disabled="true" disabled';
  const buttons = options.modes
    .map((mode) => {
      const text = options.actionLabels?.[mode] ?? modeLabel(mode);
      return `<button type="button" ${options.dataAttribute}="${mode}" aria-pressed="${String(
        options.activeMode === mode,
      )}"${disabledAttr}>${escapeHtml(text)}</button>`;
    })
    .join("");
  const emptyHtml = enabled ? "" : `<p class="empty" role="status">${escapeHtml(options.emptyMessage)}</p>`;
  return renderControlPanelHtml({
    label: options.label,
    statusText: options.statusMessages?.[status] ?? status,
    bodyHtml: `
      <div class="segmented" role="group" aria-label="${escapeAttribute(options.label)}">${buttons}</div>
      ${emptyHtml}
    `,
  });
}

function dataAttributeKey(attribute: string): string {
  return attribute.replace(/^data-/, "").replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export function bindDataAttributeClicks(
  root: ShadowRoot | null,
  attribute: string,
  onSelect: (value: string) => void,
): void {
  const datasetKey = dataAttributeKey(attribute);
  const buttons = root?.querySelectorAll<HTMLButtonElement>(`button[${attribute}]`) ?? [];
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const value =
        typeof button.getAttribute === "function"
          ? button.getAttribute(attribute)
          : (button.dataset?.[datasetKey] ?? null);
      if (value !== null) onSelect(value);
    });
  }
}
