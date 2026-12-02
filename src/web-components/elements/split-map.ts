/**
 * `<honua-split-map>` — responsive two-pane side-by-side map comparison
 * component backed by {@link syncMaps} with a camera sync toggle, pane labels,
 * and deterministic `[Symbol.dispose]` teardown.
 *
 * @module
 */

import { themedCss } from "../../controls/theme-tokens.js";
import { type SyncMapsHandle, type SyncableMap, syncMaps } from "../../map/sync-maps.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { baseStyles } from "./styles.js";

/** Layout orientation for `<honua-split-map>`. */
export type HonuaSplitMapOrientation = "horizontal" | "vertical";

/** Detail payload for `honua-split-sync-change`. */
export interface HonuaSplitSyncChangeDetail {
  readonly synced: boolean;
}

/** Caller-supplied localized copy for `<honua-split-map>`. */
export interface HonuaSplitMapMessages {
  readonly label?: string;
  readonly primaryLabel?: string;
  readonly secondaryLabel?: string;
  readonly syncOnLabel?: string;
  readonly syncOffLabel?: string;
  readonly alignLabel?: string;
  readonly syncedStatus?: string;
  readonly pausedStatus?: string;
  readonly waitingStatus?: string;
}

const SPLIT_MAP_STYLES = themedCss`
  .split-map {
    background: var(--honua-ui-bg);
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    display: grid;
    gap: 8px;
    padding: 8px;
  }
  .split-map__toolbar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: space-between;
  }
  .split-map__title {
    font-size: 14px;
    font-weight: 650;
    margin: 0;
  }
  .split-map__actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .split-map__actions button[aria-pressed="true"] {
    background: var(--honua-ui-accent);
    border-color: var(--honua-ui-accent);
    color: var(--honua-ui-accent-fg);
  }
  .split-map__actions button:focus-visible {
    outline: 2px solid var(--honua-ui-accent);
    outline-offset: 2px;
  }
  .split-map__panes {
    display: grid;
    gap: 8px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .split-map--vertical .split-map__panes {
    grid-template-columns: minmax(0, 1fr);
  }
  .split-map__pane {
    background: var(--honua-ui-surface);
    border: 1px solid var(--honua-ui-border);
    border-radius: 6px;
    display: grid;
    grid-template-rows: auto 1fr;
    min-height: 120px;
    overflow: hidden;
  }
  .split-map__pane-header {
    background: var(--honua-ui-bg);
    border-bottom: 1px solid var(--honua-ui-border);
    font-size: 12px;
    font-weight: 600;
    padding: 6px 10px;
  }
  .split-map__slot {
    display: block;
    min-height: 80px;
    position: relative;
  }
  .split-map__status {
    color: var(--honua-ui-muted);
    font-size: 12px;
    margin: 0;
  }
  @media (max-width: 640px) {
    .split-map__panes { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 240px) {
    .split-map__toolbar { align-items: flex-start; flex-direction: column; }
    .split-map__actions, .split-map__actions button { width: 100%; }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .split-map, .split-map__pane, .split-map__pane-header {
      background: Canvas;
      border-color: CanvasText;
      color: CanvasText;
    }
    .split-map__actions button { background: ButtonFace; border-color: ButtonText; color: ButtonText; }
    .split-map__actions button[aria-pressed="true"] {
      background: Highlight;
      border-color: Highlight;
      color: HighlightText;
    }
  }
`;

/** Responsive two-pane side-by-side map comparison control backed by {@link syncMaps}. */
export class HonuaSplitMapElement<T = Record<string, unknown>>
  extends HonuaElementBase<T, HonuaSplitMapMessages>
  implements Disposable
{
  public static get observedAttributes(): string[] {
    return ["label", "primary-label", "secondary-label", "sync", "orientation"];
  }

  #primaryMap: SyncableMap | undefined;
  #secondaryMap: SyncableMap | undefined;
  #syncHandle: SyncMapsHandle | undefined;

  public get primaryMap(): SyncableMap | undefined {
    return this.#primaryMap;
  }

  public set primaryMap(map: SyncableMap | undefined) {
    this.#primaryMap = map;
    this.#restartSync();
    this.render();
  }

  public get secondaryMap(): SyncableMap | undefined {
    return this.#secondaryMap;
  }

  public set secondaryMap(map: SyncableMap | undefined) {
    this.#secondaryMap = map;
    this.#restartSync();
    this.render();
  }

  public get orientation(): HonuaSplitMapOrientation {
    return this.getAttribute("orientation") === "vertical" ? "vertical" : "horizontal";
  }

  public set orientation(value: HonuaSplitMapOrientation) {
    this.setAttribute("orientation", value === "vertical" ? "vertical" : "horizontal");
  }

  public get synced(): boolean {
    return this.getAttribute("sync") !== "off";
  }

  public enableSync(): void {
    if (!this.synced) this.toggleSync();
  }

  public disableSync(): void {
    if (this.synced) this.toggleSync();
  }

  /** Connect both side-by-side maps at once. */
  public connect(primaryMap: SyncableMap, secondaryMap: SyncableMap): void {
    this.#primaryMap = primaryMap;
    this.#secondaryMap = secondaryMap;
    this.#restartSync();
    this.render();
  }

  public toggleSync(): void {
    const next = !this.synced;
    this.setAttribute("sync", next ? "on" : "off");
    if (next) this.#syncHandle?.resume();
    else this.#syncHandle?.pause();
    this.dispatchTypedEvent<HonuaSplitSyncChangeDetail>("honua-split-sync-change", { synced: next });
  }

  public syncNow(): void {
    this.#syncHandle?.syncNow(0);
  }

  public dispose(): void {
    this.#syncHandle?.dispose();
    this.#syncHandle = undefined;
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.#restartSync();
    this.render();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.dispose();
  }

  public override attributeChangedCallback(name?: string): void {
    if (name === "sync") {
      if (this.synced) this.#syncHandle?.resume();
      else this.#syncHandle?.pause();
    }
    this.render();
  }

  protected override render(): void {
    const label = this.messages.label ?? this.readStringAttribute("label", "Split map comparison");
    const primaryLabel = this.messages.primaryLabel ?? this.readStringAttribute("primary-label", "Primary map");
    const secondaryLabel =
      this.messages.secondaryLabel ?? this.readStringAttribute("secondary-label", "Comparison map");
    const hasBoth = Boolean(this.#primaryMap && this.#secondaryMap);
    const synced = this.synced;
    const syncText = synced
      ? (this.messages.syncOnLabel ?? "Sync cameras: On")
      : (this.messages.syncOffLabel ?? "Sync cameras: Off");
    const alignText = this.messages.alignLabel ?? "Align views";
    const statusText = !hasBoth
      ? (this.messages.waitingStatus ?? "Assign primaryMap and secondaryMap to synchronize cameras.")
      : synced
        ? (this.messages.syncedStatus ?? "Cameras synchronized.")
        : (this.messages.pausedStatus ?? "Camera synchronization paused.");
    this.setShadowHtml(
      renderSplitMapHtml({
        label,
        primaryLabel,
        secondaryLabel,
        orientation: this.orientation,
        synced,
        syncText,
        alignText,
        statusText,
        disabledAttr: hasBoth ? "" : " disabled",
      }),
    );
    this.#bindShadowEvents();
  }

  #bindShadowEvents(): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.querySelector<HTMLButtonElement>("[data-split-sync]")?.addEventListener("click", () => this.toggleSync());
    root.querySelector<HTMLButtonElement>("[data-split-align]")?.addEventListener("click", () => this.syncNow());
  }

  #restartSync(): void {
    this.#syncHandle?.dispose();
    this.#syncHandle = undefined;
    if (!this.isConnected || !this.#primaryMap || !this.#secondaryMap) return;
    this.#syncHandle = syncMaps([this.#primaryMap, this.#secondaryMap], {
      initialState: this.synced ? "active" : "paused",
      alignOnAttach: this.synced ? "first" : "none",
    });
  }
}

function renderSplitMapHtml(input: {
  readonly label: string;
  readonly primaryLabel: string;
  readonly secondaryLabel: string;
  readonly orientation: HonuaSplitMapOrientation;
  readonly synced: boolean;
  readonly syncText: string;
  readonly alignText: string;
  readonly statusText: string;
  readonly disabledAttr: string;
}): string {
  return `
    <style>${baseStyles()}${SPLIT_MAP_STYLES}</style>
    <section class="split-map split-map--${input.orientation}" part="panel" aria-label="${escapeAttribute(input.label)}">
      <div class="split-map__toolbar">
        <h2 class="split-map__title">${escapeHtml(input.label)}</h2>
        <div class="split-map__actions">
          <button type="button" data-split-sync="sync" aria-pressed="${String(input.synced)}"${input.disabledAttr}>${escapeHtml(input.syncText)}</button>
          <button type="button" data-split-align="align"${input.disabledAttr}>${escapeHtml(input.alignText)}</button>
        </div>
      </div>
      <div class="split-map__panes" part="panes">
        <div class="split-map__pane" part="primary-pane" role="region" aria-label="${escapeAttribute(input.primaryLabel)}">
          <div class="split-map__pane-header" part="primary-label">${escapeHtml(input.primaryLabel)}</div>
          <div class="split-map__slot"><slot name="primary"></slot></div>
        </div>
        <div class="split-map__pane" part="secondary-pane" role="region" aria-label="${escapeAttribute(input.secondaryLabel)}">
          <div class="split-map__pane-header" part="secondary-label">${escapeHtml(input.secondaryLabel)}</div>
          <div class="split-map__slot"><slot name="secondary"></slot></div>
        </div>
      </div>
      <p class="split-map__status" role="status" aria-live="polite">${escapeHtml(input.statusText)}</p>
    </section>
  `;
}
