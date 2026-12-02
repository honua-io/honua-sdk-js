import type { HonuaClient } from "../../core/client.js";
import type { MapDocumentLocator } from "../../runtime/index.js";
import { createHonuaWebComponentController } from "../controller.js";
import { HonuaMapLibreRenderer } from "../maplibre-renderer.js";
import type {
  CreateHonuaWebComponentControllerOptions,
  HonuaControllerReadyDetail,
  HonuaFeatureRecord,
  HonuaMapClickDetail,
  HonuaMapErrorDetail,
  HonuaMapHoverDetail,
  HonuaMapMessages,
  HonuaMapReadyDetail,
  HonuaSelectionChangeDetail,
  HonuaViewportChangeDetail,
  HonuaWebComponentController,
  HonuaWebComponentState,
} from "../types.js";
import { HonuaElementBase, browserOrigin, escapeHtml, setSelectedText } from "./base.js";
import {
  type HonuaMapBounds,
  type HonuaMapCameraTarget,
  type HonuaMapFitBoundsOptions,
  type HonuaMapFlyToOptions,
  type HonuaMapMoveDetail,
  bindMapViewportEvents,
  fitMapCameraBounds,
  flyMapCamera,
  readMapCameraBounds,
  readMapCameraCenter,
  readMapCameraZoom,
  setMapCameraView,
  stepMapCameraZoom,
} from "./map-camera.js";
import { mapStyles } from "./styles-elements.js";
import { baseStyles } from "./styles.js";

function formatMapVisibleLayers(format: HonuaMapMessages["visibleLayers"], count: number): string {
  if (typeof format === "function") return format(count);
  return format ? format.replace("{count}", String(count)) : `${count} visible`;
}

export class HonuaMapElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaMapMessages> {
  static get observedAttributes(): string[] {
    return ["map-package", "package-url", "src", "label"];
  }

  #options: CreateHonuaWebComponentControllerOptions<T> = {};
  #client: HonuaClient | undefined;
  #packageUrl: string | undefined;
  #renderer: HonuaMapLibreRenderer<T> | undefined;
  #packageLoadToken = 0;
  #packageLoading = false;
  #packageLoadError: string | undefined;
  #externalMap: HonuaMapCameraTarget | undefined;
  #disposeCameraEvents: (() => void) | undefined;

  public get map(): unknown | undefined {
    return this.#externalMap ?? this.#renderer?.map;
  }

  public set map(map: unknown | undefined) {
    this.#externalMap = map as HonuaMapCameraTarget | undefined;
    this.rebindCameraEvents();
  }

  public setView(center: readonly [number, number], zoom?: number): void {
    setMapCameraView(this.cameraContext(), center, zoom);
  }

  public flyTo(options: HonuaMapFlyToOptions): void {
    flyMapCamera(this.cameraContext(), options);
  }

  public fitBounds(bounds: HonuaMapBounds, options?: HonuaMapFitBoundsOptions): void {
    fitMapCameraBounds(this.cameraContext(), bounds, options);
  }

  public zoomIn(): void {
    stepMapCameraZoom(this.cameraContext(), 1);
  }

  public zoomOut(): void {
    stepMapCameraZoom(this.cameraContext(), -1);
  }

  public getCenter(): readonly [number, number] | undefined {
    return readMapCameraCenter(this.cameraContext());
  }

  public getZoom(): number | undefined {
    return readMapCameraZoom(this.cameraContext());
  }

  public getBounds(): HonuaMapBounds | undefined {
    return readMapCameraBounds(this.cameraContext());
  }

  public resize(): void {
    this.cameraContext().map?.resize?.();
  }

  public get runtime(): unknown | undefined {
    return this.#renderer?.runtime;
  }

  public get client(): HonuaClient | undefined {
    return this.#client;
  }

  public set client(client: HonuaClient | undefined) {
    this.#client = client;
    void this.syncRenderer();
  }

  public get packageUrl(): string | undefined {
    return this.#packageUrl;
  }

  public set packageUrl(value: string | undefined) {
    this.#packageUrl = value?.trim() || undefined;
    this.#packageLoadError = undefined;
    this.#packageLoading = Boolean(this.#packageUrl);
    this.render();
    if (this.#packageUrl) void this.loadMapDocumentFromUrl(this.#packageUrl);
  }

  public get mapPackage(): CreateHonuaWebComponentControllerOptions<T>["mapPackage"] {
    return this.#options.mapPackage;
  }

  public set mapPackage(mapPackage: CreateHonuaWebComponentControllerOptions<T>["mapPackage"]) {
    this.#options = { ...this.#options, ...(mapPackage ? { mapPackage } : { mapPackage: undefined }) };
    if (mapPackage) {
      this.#packageLoading = false;
      this.#packageLoadError = undefined;
      this.controller = createHonuaWebComponentController(this.#options);
    } else if (!this.controller) {
      this.ensureController();
    }
    void this.syncRenderer();
    this.render();
  }

  public get featuresBySource(): CreateHonuaWebComponentControllerOptions<T>["featuresBySource"] {
    return this.#options.featuresBySource;
  }

  public set featuresBySource(featuresBySource: CreateHonuaWebComponentControllerOptions<T>["featuresBySource"]) {
    this.#options = {
      ...this.#options,
      ...(featuresBySource ? { featuresBySource } : { featuresBySource: undefined }),
    };
    if (this.controller?.updateFeatures && featuresBySource) {
      for (const [sourceId, features] of Object.entries(featuresBySource)) {
        this.controller.updateFeatures(sourceId, features as readonly HonuaFeatureRecord<T>[]);
      }
    } else if (!this.controller) {
      this.ensureController();
    }
    this.render();
  }

  public attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    if (name === "map-package" && newValue) this.applyMapPackageAttribute(newValue);
    if ((name === "package-url" || name === "src") && newValue !== null) this.packageUrl = newValue;
    this.render();
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.ensureController();
    this.rebindCameraEvents();
    if (this.#packageUrl && !this.state?.mapPackage) void this.loadMapDocumentFromUrl(this.#packageUrl);
    void this.syncRenderer();
  }

  public disconnectedCallback(): void {
    this.#packageLoadToken += 1;
    this.#disposeCameraEvents?.();
    this.#disposeCameraEvents = undefined;
    this.#renderer?.disconnect();
    this.#renderer = undefined;
    super.disconnectedCallback();
  }

  protected override resolveControllerFromContext(): void {}

  protected controllerChanged(controller: HonuaWebComponentController<T> | undefined): void {
    if (controller) {
      this.dispatchTypedEvent<HonuaControllerReadyDetail<T>>("honua-controller-ready", { controller });
    }
    void this.syncRenderer();
  }

  protected stateChanged(state: HonuaWebComponentState<T>): void {
    void this.#renderer?.applyState(state);
  }

  protected render(): void {
    const state = this.state ?? this.controller?.getState();
    const label = this.getAttribute("label") ?? state?.mapPackage?.mapPackageId ?? "Honua map";
    const root = this.shadowRoot ?? this;
    if (!root.querySelector?.(".map")) this.renderMapScaffold(label);
    this.updateMapChrome(state, label);
    void this.syncRenderer();
  }

  private applyMapPackageAttribute(raw: string): void {
    try {
      this.mapPackage = JSON.parse(raw) as CreateHonuaWebComponentControllerOptions<T>["mapPackage"];
    } catch {
      this.#packageLoading = false;
      const message = this.messages.invalidPackage ?? "Invalid map-package JSON.";
      this.#packageLoadError = message;
      this.dispatchTypedEvent<HonuaMapErrorDetail>("honua-map-error", {
        error: new Error(message),
        message,
      });
    }
  }

  private renderMapScaffold(label: string): void {
    const messages = this.messages;
    this.setShadowHtml(`
      <style>${baseStyles()}${mapStyles()}</style>
      <section part="map" class="map" role="region" aria-label="${escapeHtml(label)}" tabindex="0">
        <div class="map__chrome">
          <div class="map__title"></div>
          <div class="map__controls" aria-label="${escapeHtml(messages.controlsLabel ?? "Map controls")}">
            <button type="button" class="icon-button" data-zoom="out" aria-label="${escapeHtml(messages.zoomOutLabel ?? "Zoom out")}">-</button>
            <output class="zoom" aria-label="${escapeHtml(messages.zoomLabel ?? "Zoom")}">0</output>
            <button type="button" class="icon-button" data-zoom="in" aria-label="${escapeHtml(messages.zoomInLabel ?? "Zoom in")}">+</button>
          </div>
        </div>
        <div class="map__canvas" part="canvas">
          <div class="map__renderer" part="renderer"></div>
          <div class="map__status" aria-live="polite"></div>
        </div>
        <div class="map__footer">
          <span data-visible-layers>${escapeHtml(formatMapVisibleLayers(messages.visibleLayers, 0))}</span>
          <span data-center>${escapeHtml(messages.noCenter ?? "No center")}</span>
        </div>
      </section>
    `);
    this.bindMapChrome();
  }

  private updateMapChrome(state: HonuaWebComponentState<T> | undefined, label: string): void {
    const layers = state?.layers ?? [];
    const viewport = state?.viewport ?? {};
    const visibleCount = layers.filter((layer) => layer.visible).length;
    const messages = this.messages;
    const nextRoot = this.shadowRoot ?? this;
    nextRoot.querySelector(".map")?.setAttribute("aria-label", label);
    setSelectedText(nextRoot, ".map__title", label);
    setSelectedText(nextRoot, ".zoom", String(viewport.zoom?.toFixed?.(1) ?? viewport.zoom ?? 0));
    setSelectedText(nextRoot, "[data-visible-layers]", formatMapVisibleLayers(messages.visibleLayers, visibleCount));
    setSelectedText(
      nextRoot,
      "[data-center]",
      viewport.center ? viewport.center.join(", ") : (messages.noCenter ?? "No center"),
    );
    setSelectedText(nextRoot, ".map__status", this.mapStatusText(state));
  }

  private ensureController(): void {
    if (this.controller) return;
    this.controller = createHonuaWebComponentController(this.#options);
  }

  private bindMapChrome(): void {
    const buttons = this.shadowRoot?.querySelectorAll<HTMLButtonElement>("[data-zoom]") ?? [];
    for (const button of buttons) {
      button.addEventListener("click", () => {
        const direction = button.dataset.zoom === "in" ? 1 : -1;
        const nextZoom = (this.controller?.getState().viewport.zoom ?? 0) + direction;
        this.controller?.setViewport({ zoom: nextZoom });
        this.dispatchTypedEvent<HonuaViewportChangeDetail>("honua-viewport-change", { zoom: nextZoom });
      });
    }
  }

  private async syncRenderer(): Promise<void> {
    if (!this.isConnected || !this.controller) return;
    const container = this.shadowRoot?.querySelector<HTMLElement>(".map__renderer");
    if (!container) return;
    if (!this.#renderer) this.#renderer = this.createRenderer(container);
    const state = this.controller.getState();
    this.state = state;
    await this.#renderer.applyState(state);
  }

  private createRenderer(container: HTMLElement): HonuaMapLibreRenderer<T> {
    return new HonuaMapLibreRenderer<T>({
      container,
      getClient: () => this.#client,
      getController: () => this.controller,
      onReady: (detail) => {
        this.rebindCameraEvents();
        this.dispatchTypedEvent<HonuaMapReadyDetail<T>>("honua-map-ready", detail);
        this.render();
      },
      onError: (detail) => {
        this.dispatchTypedEvent<HonuaMapErrorDetail>("honua-map-error", detail);
        setSelectedText(this.shadowRoot, ".map__status", detail.message);
      },
      onViewport: (detail) => {
        this.dispatchTypedEvent<HonuaViewportChangeDetail>("honua-viewport-change", detail);
        this.render();
      },
      onClick: (detail) => this.dispatchTypedEvent<HonuaMapClickDetail<T>>("honua-map-click", detail),
      onHover: (detail) => this.dispatchTypedEvent<HonuaMapHoverDetail<T>>("honua-map-hover", detail),
      onSelection: (detail) => this.dispatchTypedEvent<HonuaSelectionChangeDetail<T>>("honua-selection-change", detail),
    });
  }

  private async loadMapDocumentFromUrl(locator: MapDocumentLocator): Promise<void> {
    const token = ++this.#packageLoadToken;
    this.#packageLoading = true;
    this.#packageLoadError = undefined;
    this.render();
    try {
      const [{ fetchMapDocument }, { HonuaClient }] = await Promise.all([
        import("../../runtime/map-package-fetch.js"),
        import("../../core/client.js"),
      ]);
      if (token !== this.#packageLoadToken) return;
      const client = this.#client ?? new HonuaClient({ baseUrl: browserOrigin() });
      const result = await fetchMapDocument(locator, {
        client,
        requireStyleRefResolution: false,
        allowInvalid: false,
      });
      if (token !== this.#packageLoadToken) return;
      this.mapPackage = result.mapPackage;
      this.#packageLoading = false;
      this.#packageLoadError = undefined;
      await this.syncRenderer();
      this.render();
    } catch (error) {
      if (token !== this.#packageLoadToken) return;
      this.#packageLoading = false;
      this.#packageLoadError = error instanceof Error ? error.message : String(error);
      this.dispatchTypedEvent<HonuaMapErrorDetail>("honua-map-error", {
        error,
        message: this.#packageLoadError,
      });
      this.render();
    }
  }

  private mapStatusText(state: HonuaWebComponentState<T> | undefined): string {
    if (this.#packageLoadError) return this.#packageLoadError;
    if (state?.mapPackage) return "";
    if (this.#packageLoading || this.#packageUrl) return this.messages.loadingPackage ?? "Loading map document";
    return this.messages.noPackage ?? "No map document";
  }

  private cameraContext() {
    return { map: this.map as HonuaMapCameraTarget | undefined, controller: this.controller };
  }

  private rebindCameraEvents(): void {
    this.#disposeCameraEvents?.();
    const syncController = !this.#renderer?.map;
    this.#disposeCameraEvents = bindMapViewportEvents(this.cameraContext(), (name, detail) => {
      if (syncController && name === "honua-map-moveend") {
        this.syncViewportFromMoveEnd(detail as HonuaMapMoveDetail);
      }
      this.dispatchTypedEvent(name, detail);
    });
  }

  private syncViewportFromMoveEnd(detail: HonuaMapMoveDetail): void {
    if (!detail.center && detail.zoom === undefined && !detail.bounds) return;
    this.controller?.setViewport({
      ...(detail.center ? { center: [detail.center[0], detail.center[1]] as [number, number] } : {}),
      ...(detail.zoom !== undefined ? { zoom: detail.zoom } : {}),
      ...(detail.bounds
        ? {
            bbox: [detail.bounds[0], detail.bounds[1], detail.bounds[2], detail.bounds[3]] as [
              number,
              number,
              number,
              number,
            ],
          }
        : {}),
    });
  }
}
