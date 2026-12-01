import type { HonuaLegendItem, HonuaLegendMessages } from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { legendStyles } from "./styles-elements.js";
import { baseStyles, listStyles } from "./styles.js";

function renderLegendItemHtml(item: HonuaLegendItem, index: number): string {
  const swatch = item.iconUrl
    ? `<img class="swatch" alt="" aria-hidden="true" src="${escapeAttribute(item.iconUrl)}" />`
    : `<span class="swatch swatch-${index}" aria-hidden="true"></span>`;
  return `
    <li role="listitem" data-legend-item="${escapeAttribute(item.id)}">
      ${swatch}
      <span>${escapeHtml(item.label)}</span>
    </li>
  `;
}

/**
 * `<honua-legend>` — the survival-tier legend (issue #493). Renders
 * swatch+label rows from the controller's runtime legend model
 * (`HonuaLegendItem[]` derived from the map package / renderer metadata) and
 * reacts to layer visibility changes: entries carrying a `layerId` are hidden
 * while that layer is toggled off, unless the `include-hidden` attribute is
 * present.
 *
 * Headless hosts (for example the client-compat Legend shim delegating through
 * `HonuaWidgetHost`) can bypass the controller and assign the `items`
 * property directly.
 *
 * Swatches are `aria-hidden` presentation; the text labels carry the meaning.
 * Theme via the `--honua-ui-*` CSS custom properties.
 */
export class HonuaLegendElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaLegendMessages> {
  static get observedAttributes(): string[] {
    return ["for", "label", "include-hidden"];
  }

  #itemsOverride: readonly HonuaLegendItem[] | undefined;

  /**
   * Explicit legend items. When set, these render instead of the controller
   * state's legend (visibility coupling still applies when the controller is
   * also present). Assign `undefined` to return to controller-driven items.
   */
  public get items(): readonly HonuaLegendItem[] | undefined {
    return this.#itemsOverride;
  }

  public set items(items: readonly HonuaLegendItem[] | undefined) {
    this.#itemsOverride = items;
    this.render();
  }

  /** Render entries for hidden layers too. Reflects the `include-hidden` attribute. */
  public get includeHidden(): boolean {
    return typeof this.hasAttribute === "function" && this.hasAttribute("include-hidden");
  }

  /** The items currently rendered (after layer-visibility filtering). */
  public get visibleItems(): readonly HonuaLegendItem[] {
    const items = this.#itemsOverride ?? this.state?.legend ?? [];
    if (this.includeHidden) return items;
    const layers = this.state?.layers ?? [];
    return items.filter((item) => {
      if (!item.layerId) return true;
      const layer = layers.find((candidate) => candidate.id === item.layerId);
      return layer ? layer.visible : true;
    });
  }

  protected render(): void {
    const legend = this.visibleItems;
    const label = this.messages.label ?? this.getAttribute("label") ?? "Legend";
    const swatchStyles = legend
      .map((item, index) => `.swatch-${index} { --swatch: ${escapeAttribute(item.color ?? "#64748b")}; }`)
      .join("\n");
    const itemsHtml =
      legend.length === 0
        ? `<li class="empty">${escapeHtml(this.messages.noLegend ?? "No legend")}</li>`
        : legend.map((item, index) => renderLegendItemHtml(item, index)).join("");
    this.setShadowHtml(`
      <style>${baseStyles()}${listStyles()}${legendStyles()}${swatchStyles}</style>
      <section class="panel" part="panel" aria-label="${escapeHtml(label)}">
        <h2>${escapeHtml(label)}</h2>
        <ul class="legend" role="list">
          ${itemsHtml}
        </ul>
      </section>
    `);
  }
}
