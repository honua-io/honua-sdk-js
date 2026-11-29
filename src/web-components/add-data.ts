/**
 * `<honua-add-data>`: drop or choose a file, or paste a URL, and see it on the
 * map and in the layer list for this session only. Files are read in the
 * browser; nothing is uploaded.
 */

import { type PmtilesModuleLike, describePmtilesArchive } from "../contract/pmtiles.js";
import { escapeHtml } from "../controls/element-utils.js";
import { ensurePmtilesProtocol } from "../runtime/pmtiles-protocol.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import {
  type HonuaOverlayLayer,
  type HonuaOverlayMap,
  removeOverlay,
  setOverlayOpacity,
  setOverlayVisibility,
  showGeoJsonOverlay,
  showTileOverlay,
} from "./map-overlay.js";
import {
  type HonuaGeoparquetSessionReader,
  type HonuaSessionData,
  HonuaSessionDataError,
  type HonuaSessionDataFormat,
  type HonuaSessionDataLimits,
  type HonuaSessionFile,
  readSessionDataFile,
  readSessionDataUrl,
} from "./session-data.js";
import type { HonuaLayerModel, HonuaWebComponentController } from "./types.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

/** A layer this control added. */
export interface HonuaSessionLayer {
  readonly id: string;
  readonly name: string;
  readonly format: HonuaSessionDataFormat;
  /** Feature count; absent for tile archives. */
  readonly featureCount?: number;
  /** CSV rows left out for missing or out-of-range coordinates. */
  readonly skippedRows?: number;
}

export type HonuaAddDataStatus = "idle" | "reading" | "added" | "removed" | "error";

export interface HonuaAddDataChangeDetail {
  readonly status: HonuaAddDataStatus;
  readonly layer?: HonuaSessionLayer;
  readonly error?: HonuaSessionDataError;
}

/** Replaceable user-visible text. */
export interface HonuaAddDataMessages {
  readonly label?: string;
  readonly fileLabel?: string;
  readonly urlLabel?: string;
  readonly addUrl?: string;
  readonly remove?: (layerName: string) => string;
  readonly idle?: string;
  readonly reading?: string;
  readonly added?: (layer: HonuaSessionLayer) => string;
  readonly removed?: (layerName: string) => string;
  /** Text for a failure; defaults to the error message. */
  readonly error?: (error: HonuaSessionDataError) => string;
  readonly noMap?: string;
}

const ACCEPTED_FILES = ".geojson,.json,.csv,.parquet,.geoparquet,.pmtiles";
const SESSION_PAINT = { color: "#7c3aed", fillOpacity: 0.35 } as const;

const STYLES = `
:host { display: block; }
section { display: grid; gap: 0.5rem; }
h3, p { margin: 0; }
[part="dropzone"] { display: grid; gap: 0.25rem; padding-block: 0.75rem; padding-inline: 0.75rem; border: 1px dashed currentColor; }
form { display: flex; gap: 0.25rem; flex-wrap: wrap; }
input[type="url"] { flex: 1 1 12rem; min-inline-size: 0; }
ul { margin: 0; padding-inline-start: 1.25rem; }
`;

/** Where a layer was drawn, so it is removed from that map and controller even after they are replaced. */
interface SessionLayerTarget {
  readonly map: HonuaOverlayMap;
  readonly controller: HonuaWebComponentController | undefined;
}

interface AddedLayer extends HonuaSessionLayer {
  readonly target: SessionLayerTarget;
  readonly overlay: readonly HonuaOverlayLayer[];
  readonly release?: () => void;
  readonly visible: boolean;
  readonly opacity: number;
}

let nextSessionLayer = 0;

function sessionLayerId(name: string): string {
  nextSessionLayer += 1;
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "data";
  return `session:${slug}-${nextSessionLayer}`;
}

export class HonuaAddDataElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #map: HonuaOverlayMap | undefined;
  #controller: HonuaWebComponentController | undefined;
  #controllerSubscription: { remove(): void } | undefined;
  #messages: HonuaAddDataMessages = {};
  #layers: AddedLayer[] = [];
  #status: HonuaAddDataStatus = "idle";
  #statusText = "";
  #connected = false;

  /** GeoParquet reader, for example `createGeoparquetSessionReader()` from `@honua/sdk-js/geoparquet`. */
  public geoparquet: HonuaGeoparquetSessionReader | undefined;
  /** Size and feature limits. */
  public limits: HonuaSessionDataLimits | undefined;
  /**
   * The `PMTiles` class from the `pmtiles` package, used to read an archive's
   * layers. Bundled apps (Vite and similar) must set it, as for `inspectPmtilesArchive`.
   */
  public pmtiles: PmtilesModuleLike | undefined;

  public get map(): HonuaOverlayMap | undefined {
    return this.#map;
  }

  public set map(map: HonuaOverlayMap | undefined) {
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
    this.#controllerSubscription = this.#connected ? this.#subscribe(controller) : undefined;
  }

  public get messages(): HonuaAddDataMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaAddDataMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  public get layers(): readonly HonuaSessionLayer[] {
    return this.#layers.map(publicLayer);
  }

  public get status(): HonuaAddDataStatus {
    return this.#status;
  }

  public connectedCallback(): void {
    this.#connected = true;
    this.#resolveFromFor();
    this.#controllerSubscription ??= this.#subscribe(this.#controller);
    this.render();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#controllerSubscription?.remove();
    this.#controllerSubscription = undefined;
    for (const layer of [...this.#layers]) this.#detach(layer);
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
    this.#detach(layer);
    this.#layers = this.#layers.filter((candidate) => candidate !== layer);
    this.#report("removed", this.#messages.removed?.(layer.name) ?? `Removed ${layer.name}.`, publicLayer(layer));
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
    if (!map?.addSource) {
      this.#fail(
        new HonuaSessionDataError("map-unavailable", this.#messages.noMap ?? "No map is available to add data to."),
      );
      return undefined;
    }
    this.#status = "reading";
    this.#statusText = this.#messages.reading ?? "Reading…";
    this.render();
    try {
      const layer = await this.#attach(await read(), { map, controller: this.#controller });
      this.#layers = [...this.#layers, layer];
      const added = publicLayer(layer);
      this.#report("added", this.#messages.added?.(added) ?? addedText(added), added);
      return added;
    } catch (error) {
      this.#fail(
        error instanceof HonuaSessionDataError
          ? error
          : new HonuaSessionDataError("invalid-content", "The data could not be added to the map.", { cause: error }),
      );
      return undefined;
    }
  }

  async #attach(data: HonuaSessionData, target: SessionLayerTarget): Promise<AddedLayer> {
    const id = sessionLayerId(data.name);
    const base = { id, name: data.name, format: data.format, target, visible: true, opacity: 1 };
    if (data.kind === "features") {
      this.#assertConnected();
      const overlay = showGeoJsonOverlay(target.map, { id, data: data.data, paint: SESSION_PAINT });
      target.controller?.addLayer?.(layerModel(id, data.name, "geojson", data.format));
      return {
        ...base,
        overlay,
        featureCount: data.data.features.length,
        ...(data.skippedRows ? { skippedRows: data.skippedRows } : {}),
      };
    }
    try {
      await ensurePmtilesProtocol();
      const archiveUrl = data.url.slice("pmtiles://".length);
      const description = await describePmtilesArchive(archiveUrl, this.pmtiles ? { PMTiles: this.pmtiles } : {});
      if (description.tileKind === "unknown") throw new RangeError("Unknown PMTiles tile type.");
      this.#assertConnected();
      const overlay = showTileOverlay(target.map, {
        id,
        url: data.url,
        tileType: description.tileKind === "mvt" ? "vector" : "raster",
        vectorLayers: description.vectorLayers.map((layer) => layer.id),
        paint: SESSION_PAINT,
      });
      target.controller?.addLayer?.(layerModel(id, data.name, overlay[0]?.type ?? "raster", data.format));
      return { ...base, overlay, ...(data.release ? { release: data.release } : {}) };
    } catch (cause) {
      data.release?.();
      if (cause instanceof HonuaSessionDataError) throw cause;
      throw new HonuaSessionDataError("invalid-content", `"${data.name}" could not be opened as a PMTiles archive.`, {
        cause,
      });
    }
  }

  /** A panel removed while reading must not draw afterwards: nothing would remove the layer. */
  #assertConnected(): void {
    if (!this.#connected) {
      throw new HonuaSessionDataError("map-unavailable", "The panel was removed before the data was added.");
    }
  }

  #detach(layer: AddedLayer): void {
    removeOverlay(layer.target.map, layer.id, layer.overlay);
    layer.target.controller?.removeLayer?.(layer.id);
    layer.release?.();
  }

  #subscribe(controller: HonuaWebComponentController | undefined): { remove(): void } | undefined {
    return controller?.subscribe((state) => this.#syncLayerState(state.layers));
  }

  #syncLayerState(models: readonly HonuaLayerModel[]): void {
    this.#layers = this.#layers.map((layer) => {
      const model = models.find((candidate) => candidate.id === layer.id);
      if (!model) return layer;
      const opacity = model.opacity ?? 1;
      if (model.visible !== layer.visible) setOverlayVisibility(layer.target.map, layer.overlay, model.visible);
      if (opacity !== layer.opacity) setOverlayOpacity(layer.target.map, layer.overlay, opacity);
      return { ...layer, visible: model.visible, opacity };
    });
  }

  #resolveFromFor(): void {
    const forId = this.getAttribute("for");
    const root = this.getRootNode?.() as Document | ShadowRoot | undefined;
    if (!forId || !root || !("getElementById" in root)) return;
    const host = root.getElementById(forId) as {
      map?: HonuaOverlayMap;
      controller?: HonuaWebComponentController;
    } | null;
    if (!this.#map && host?.map) this.#map = host.map;
    if (!this.#controller && host?.controller) this.controller = host.controller;
  }

  #fail(error: HonuaSessionDataError): void {
    this.#report("error", this.#messages.error?.(error) ?? error.message, undefined, error);
  }

  #report(status: HonuaAddDataStatus, text: string, layer?: HonuaSessionLayer, error?: HonuaSessionDataError): void {
    this.#status = status;
    this.#statusText = text;
    this.render();
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const detail: HonuaAddDataChangeDetail = { status, ...(layer ? { layer } : {}), ...(error ? { error } : {}) };
    this.dispatchEvent(new globalDom.CustomEvent("honua-add-data-change", { bubbles: true, composed: true, detail }));
  }

  private render(): void {
    if (!this.#connected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const root = this.shadowRoot;
    if (!root) return;
    const messages = this.#messages;
    const label = this.getAttribute("label") ?? messages.label ?? "Add data";
    const status =
      this.#status === "idle"
        ? (messages.idle ?? "Drop a GeoJSON, CSV, GeoParquet or PMTiles file.")
        : this.#statusText;
    const role = this.#status === "error" ? "alert" : "status";
    const items = this.#layers
      .map((layer) => {
        const removeLabel = messages.remove?.(layer.name) ?? `Remove ${layer.name}`;
        return `<li><span part="layer-name">${escapeHtml(layer.name)}</span> <button type="button" part="remove" data-remove="${escapeHtml(layer.id)}">${escapeHtml(removeLabel)}</button></li>`;
      })
      .join("");
    renderCspSafeShadowHtml(
      root,
      `<style>${STYLES}</style><section part="add-data" aria-label="${escapeHtml(label)}" aria-busy="${String(
        this.#status === "reading",
      )}"><h3 part="label">${escapeHtml(label)}</h3><div part="dropzone" data-dropzone><label>${escapeHtml(
        messages.fileLabel ?? "Choose a file",
      )} <input type="file" name="file" accept="${ACCEPTED_FILES}" /></label></div><form part="url-form"><label for="honua-add-data-url">${escapeHtml(
        messages.urlLabel ?? "Data URL",
      )}</label><input id="honua-add-data-url" type="url" name="url" inputmode="url" /><button type="submit">${escapeHtml(
        messages.addUrl ?? "Add",
      )}</button></form><p part="status" role="${role}" aria-live="polite">${escapeHtml(status)}</p>${
        items ? `<ul part="layers">${items}</ul>` : ""
      }</section>`,
    );
    this.#bindControls(root);
  }

  #bindControls(root: ShadowRoot): void {
    const dropzone = root.querySelector<HTMLElement>("[data-dropzone]");
    dropzone?.addEventListener("dragover", (event) => event.preventDefault());
    dropzone?.addEventListener("drop", (event) => {
      event.preventDefault();
      const file = event.dataTransfer?.files?.[0];
      if (file) void this.addFile(file);
    });
    root.querySelector<HTMLInputElement>("input[type=file]")?.addEventListener("change", (event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (file) void this.addFile(file);
    });
    root.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const url = root.querySelector<HTMLInputElement>("input[type=url]")?.value ?? "";
      void this.addUrl(url);
    });
    root.querySelectorAll<HTMLButtonElement>("button[data-remove]").forEach((button) => {
      button.addEventListener("click", () => this.removeLayer(button.dataset.remove ?? ""));
    });
  }
}

function layerModel(id: string, title: string, type: string, format: HonuaSessionDataFormat): HonuaLayerModel {
  return { id, title, type, visible: true, opacity: 1, metadata: { session: true, format } };
}

function publicLayer(layer: AddedLayer): HonuaSessionLayer {
  return {
    id: layer.id,
    name: layer.name,
    format: layer.format,
    ...(layer.featureCount === undefined ? {} : { featureCount: layer.featureCount }),
    ...(layer.skippedRows === undefined ? {} : { skippedRows: layer.skippedRows }),
  };
}

function addedText(layer: HonuaSessionLayer): string {
  const count =
    layer.featureCount === undefined
      ? ""
      : ` (${layer.featureCount.toLocaleString()} ${layer.featureCount === 1 ? "feature" : "features"}${
          layer.skippedRows ? `, ${layer.skippedRows.toLocaleString()} rows without coordinates skipped` : ""
        })`;
  return `Added ${layer.name}${count} for this session.`;
}

declare global {
  interface HTMLElementEventMap {
    "honua-add-data-change": CustomEvent<HonuaAddDataChangeDetail>;
  }
}
