/**
 * `<honua-add-data>`: drop or choose a file, or paste a URL, and see it on the
 * map and in the layer list for this session only. Files are read in the
 * browser; nothing is uploaded.
 */

import type { PmtilesModuleLike } from "../contract/pmtiles.js";
import {
  type AttachedSessionLayer,
  type HonuaSessionLayer,
  attachSessionLayer,
  detachSessionLayer,
  raiseSessionLayers,
  sessionLayerSummary,
  syncSessionLayer,
} from "./add-data-layers.js";
import { type HonuaAddDataMessages, type HonuaAddDataStatus, addedText, renderAddDataPanel } from "./add-data-view.js";
import { type HonuaPanelOverlayMap, canDrawOverlay } from "./panel-overlay.js";
import {
  type HonuaGeoparquetSessionReader,
  type HonuaSessionData,
  HonuaSessionDataError,
  type HonuaSessionDataLimits,
  type HonuaSessionFile,
  invalidContent,
} from "./session-data-types.js";
import { readSessionDataFile, readSessionDataUrl } from "./session-data.js";
import type { HonuaLayerModel, HonuaWebComponentController } from "./types.js";

export type { HonuaAddDataMessages, HonuaAddDataStatus } from "./add-data-view.js";
export type { HonuaSessionLayer } from "./add-data-layers.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export interface HonuaAddDataChangeDetail {
  readonly status: HonuaAddDataStatus;
  readonly layer?: HonuaSessionLayer;
  readonly error?: HonuaSessionDataError;
}

interface StatusReport extends HonuaAddDataChangeDetail {
  readonly text: string;
}

export class HonuaAddDataElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #map: HonuaPanelOverlayMap | undefined;
  #controller: HonuaWebComponentController | undefined;
  #controllerSubscription: { remove(): void } | undefined;
  #messages: HonuaAddDataMessages = {};
  #layers: AttachedSessionLayer[] = [];
  #status: HonuaAddDataStatus = "idle";
  #statusText = "";
  #connected = false;
  /** Incremented on every disconnect, so an add started before it cannot draw after a reconnect. */
  #connection = 0;
  #packageOrder = "";

  /** GeoParquet reader, for example `createGeoparquetSessionReader()` from `@honua/sdk-js/geoparquet`. */
  public geoparquet: HonuaGeoparquetSessionReader | undefined;
  /** Size and feature limits. */
  public limits: HonuaSessionDataLimits | undefined;
  /**
   * The `PMTiles` class from the `pmtiles` package, used to read an archive's
   * layers. Bundled apps (Vite and similar) must set it, as for `inspectPmtilesArchive`.
   */
  public pmtiles: PmtilesModuleLike | undefined;

  public get map(): HonuaPanelOverlayMap | undefined {
    return this.#map;
  }

  public set map(map: HonuaPanelOverlayMap | undefined) {
    this.#map = map;
    this.render();
  }

  /** Controller whose layer list shows the session layers. */
  public get controller(): HonuaWebComponentController | undefined {
    return this.#controller;
  }

  public set controller(controller: HonuaWebComponentController | undefined) {
    if (controller === this.#controller) return;
    this.#controllerSubscription?.remove();
    this.#controller = controller;
    this.#controllerSubscription = this.#connected
      ? controller?.subscribe((state) => this.#syncLayerState(state.layers))
      : undefined;
  }

  public get messages(): HonuaAddDataMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaAddDataMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  public get layers(): readonly HonuaSessionLayer[] {
    return this.#layers.map(sessionLayerSummary);
  }

  public get status(): HonuaAddDataStatus {
    return this.#status;
  }

  public connectedCallback(): void {
    this.#connected = true;
    this.#resolveFromFor();
    this.#controllerSubscription ??= this.#controller?.subscribe((state) => this.#syncLayerState(state.layers));
    this.render();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#connection += 1;
    this.#controllerSubscription?.remove();
    this.#controllerSubscription = undefined;
    for (const layer of this.#layers) detachSessionLayer(layer);
    this.#layers = [];
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  /** Add a dropped or chosen file. Resolves to the layer, or `undefined` after reporting the failure. */
  public addFile(file: HonuaSessionFile): Promise<HonuaSessionLayer | undefined> {
    return this.#add(() => readSessionDataFile(file, this.#readOptions()));
  }

  /** Add the data at a URL. Resolves to the layer, or `undefined` after reporting the failure. */
  public addUrl(url: string): Promise<HonuaSessionLayer | undefined> {
    return this.#add(() => readSessionDataUrl(url, this.#readOptions()));
  }

  /** Remove a session layer from the map and the layer list. */
  public removeLayer(layerId: string): void {
    const layer = this.#layers.find((candidate) => candidate.id === layerId);
    if (!layer) return;
    detachSessionLayer(layer);
    this.#layers = this.#layers.filter((candidate) => candidate !== layer);
    const text = this.#messages.removed?.(layer.name) ?? `Removed ${layer.name}.`;
    this.#report({ status: "removed", text, layer: sessionLayerSummary(layer) });
  }

  #readOptions() {
    return {
      ...(this.limits ? { limits: this.limits } : {}),
      ...(this.geoparquet ? { geoparquet: this.geoparquet } : {}),
    };
  }

  async #add(read: () => Promise<HonuaSessionData>): Promise<HonuaSessionLayer | undefined> {
    this.#resolveFromFor();
    const map = this.#map;
    if (!canDrawOverlay(map)) {
      const noMap = this.#messages.noMap ?? "No map is available to add data to.";
      this.#fail(new HonuaSessionDataError("map-unavailable", noMap));
      return undefined;
    }
    this.#status = "reading";
    this.#statusText = this.#messages.reading ?? "Reading…";
    this.render();
    const target = { map, controller: this.#controller };
    const assertLive = this.#liveCheck();
    try {
      const data = await read();
      const layer = await attachSessionLayer(data, target, {
        ...(this.pmtiles ? { pmtiles: this.pmtiles } : {}),
        assertLive,
      });
      this.#layers = [...this.#layers, layer];
      const added = sessionLayerSummary(layer);
      this.#report({ status: "added", text: this.#messages.added?.(added) ?? addedText(added), layer: added });
      return added;
    } catch (error) {
      const failure =
        error instanceof HonuaSessionDataError
          ? error
          : invalidContent("The data could not be added to the map.", { cause: error });
      this.#fail(failure);
      return undefined;
    }
  }

  /** A panel removed while reading must not draw afterwards, even once reconnected: nothing would remove the layer. */
  #liveCheck(): () => void {
    const connection = this.#connection;
    return () => {
      if (!this.#connected || connection !== this.#connection) {
        throw new HonuaSessionDataError("map-unavailable", "The panel was removed before the data was added.");
      }
    };
  }

  #syncLayerState(models: readonly HonuaLayerModel[]): void {
    this.#layers = this.#layers.map((layer) => {
      const model = models.find((candidate) => candidate.id === layer.id);
      return model ? syncSessionLayer(layer, model) : layer;
    });
    const packageOrder = models
      .filter((model) => model.metadata?.session !== true)
      .map((model) => model.id)
      .join("\n");
    if (packageOrder !== this.#packageOrder && this.#packageOrder !== "") raiseSessionLayers(this.#layers);
    this.#packageOrder = packageOrder;
  }

  /** `for` names a `<honua-map>`; it is read again when data is added, so a map that becomes ready later is used. */
  #resolveFromFor(): void {
    const forId = this.getAttribute("for");
    const root = this.getRootNode?.() as Document | ShadowRoot | undefined;
    if (!forId || !root || !("getElementById" in root)) return;
    const host = root.getElementById(forId) as {
      map?: HonuaPanelOverlayMap;
      controller?: HonuaWebComponentController;
    } | null;
    this.#map ??= host?.map;
    if (!this.#controller && host?.controller) this.controller = host.controller;
  }

  #fail(error: HonuaSessionDataError): void {
    this.#report({ status: "error", text: this.#messages.error?.(error) ?? error.message, error });
  }

  #report({ text, ...detail }: StatusReport): void {
    this.#status = detail.status;
    this.#statusText = text;
    this.render();
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent("honua-add-data-change", { bubbles: true, composed: true, detail }));
  }

  private render(): void {
    if (!this.#connected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) return;
    renderAddDataPanel(
      this.shadowRoot,
      {
        label: this.getAttribute("label") ?? this.#messages.label ?? "Add data",
        status: this.#status,
        statusText: this.#statusText,
        layers: this.layers,
        messages: this.#messages,
      },
      {
        addFile: (file) => void this.addFile(file),
        addUrl: (url) => void this.addUrl(url),
        removeLayer: (layerId) => this.removeLayer(layerId),
      },
    );
  }
}

declare global {
  interface HTMLElementEventMap {
    "honua-add-data-change": CustomEvent<HonuaAddDataChangeDetail>;
  }
}
