import { listenForHonuaMapReady, resolveHonuaMapFromContext } from "../../controls/element-utils.js";
import { LOCATE_SHOW_POSITION_ATTRIBUTE, LOCATE_TRACK_ATTRIBUTE, LocateSession } from "../locate-control.js";
import type { HonuaDistanceRankedFeature, HonuaLocatePosition } from "../locate-position.js";
import type { HonuaOverlayMap } from "../map-overlay.js";
import type { HonuaLocateControlMessages } from "../types.js";
import { HonuaElementBase, escapeHtml } from "./base.js";
import { renderControlPanelHtml } from "./control-panel.js";

/**
 * `<honua-locate-control>` centers the shared map controller on a configured
 * `latitude` / `longitude` pair or on the browser's geolocation. `track`
 * watches the position, `show-position` draws a marker and accuracy ring on
 * the bound map; the request and marker logic lives in {@link LocateSession}.
 */
export class HonuaLocateControlElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaLocateControlMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "label", "latitude", "longitude", "zoom", LOCATE_TRACK_ATTRIBUTE, LOCATE_SHOW_POSITION_ATTRIBUTE];
  }

  #disposeMapReady: (() => void) | undefined;
  readonly #session = new LocateSession({
    getAttribute: (name) => this.getAttribute(name),
    hasAttribute: (name) => this.hasAttribute(name),
    messages: () => this.messages,
    dispatch: (type, detail) => this.dispatchTypedEvent(type, detail),
    setViewport: (viewport) => this.controller?.setViewport(viewport),
    changed: () => this.render(),
  });

  /** The map the position marker is drawn on; an assigned map stays bound across detach and reattach. */
  public get map(): HonuaOverlayMap | undefined {
    return this.#session.map;
  }

  public set map(map: HonuaOverlayMap | undefined) {
    this.#session.assignMap(map);
  }

  /** The latest located position. */
  public get position(): HonuaLocatePosition | undefined {
    return this.#session.position;
  }

  /** Whether a position watch is running. */
  public get tracking(): boolean {
    return this.#session.tracking;
  }

  /** Ranks features nearest first from the latest position; input order when nothing is located yet. */
  public sortByDistance<F extends { readonly geometry?: unknown }>(
    features: readonly F[],
  ): HonuaDistanceRankedFeature<F>[] {
    return this.#session.ranked(features);
  }

  /** Requests one fix, or starts the position watch when `track` is set. Replaces any request in progress. */
  public locate(): void {
    this.#session.locate();
  }

  /** Stops a running position watch. The last position and its marker stay. */
  public stopTracking(): void {
    this.#session.stopTracking();
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.#disposeMapReady ??= listenForHonuaMapReady(this, (map) => {
      if (!this.getAttribute("for") && this.#session.map) return;
      this.#session.adoptMap(map as HonuaOverlayMap);
    });
    if (this.#session.map) this.#session.syncOverlay();
    else this.#session.adoptMap(resolveHonuaMapFromContext(this) as HonuaOverlayMap | undefined);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#disposeMapReady?.();
    this.#disposeMapReady = undefined;
    this.#session.detach();
  }

  public attributeChangedCallback(name?: string): void {
    this.resolveControllerFromContext();
    if (name === "for") this.#session.adoptMap(resolveHonuaMapFromContext(this) as HonuaOverlayMap | undefined);
    if (name === LOCATE_TRACK_ATTRIBUTE && !this.hasAttribute(LOCATE_TRACK_ATTRIBUTE)) this.stopTracking();
    if (name === LOCATE_SHOW_POSITION_ATTRIBUTE) this.#session.syncOverlay();
    this.render();
  }

  protected render(): void {
    const label = this.getAttribute("label") ?? "Locate";
    const session = this.#session;
    const supported = session.supported;
    const status = supported ? session.status : "unsupported";
    const tracks = this.hasAttribute(LOCATE_TRACK_ATTRIBUTE);
    const bodyHtml = `
      <button type="button" data-locate="action" ${tracks ? `aria-pressed="${session.tracking}"` : ""} ${
        supported ? "" : "disabled"
      }>${escapeHtml(this.#actionLabel())}</button>
      <p class="empty" role="status">${escapeHtml(session.message || this.#idleMessage())}</p>
    `;
    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText: this.messages.status?.[status] ?? status,
        bodyHtml,
        ...(session.reason ? { sectionAttributes: ` data-locate-reason="${session.reason}"` } : {}),
      }),
    );
    this.shadowRoot?.querySelector<HTMLButtonElement>("button[data-locate]")?.addEventListener("click", () => {
      if (this.tracking) this.stopTracking();
      else this.locate();
    });
  }

  #actionLabel(): string {
    if (this.tracking) return this.messages.stopTrackingLabel ?? "Stop tracking";
    if (this.hasAttribute(LOCATE_TRACK_ATTRIBUTE)) return this.messages.trackLabel ?? "Track location";
    return this.messages.actionLabel ?? "Use location";
  }

  #idleMessage(): string {
    if (this.#session.supported) return this.messages.initial ?? "Centers the shared map controller.";
    return this.messages.unavailable ?? "Geolocation is unavailable.";
  }
}
