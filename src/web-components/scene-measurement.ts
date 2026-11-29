/**
 * `<honua-scene-measurement>`: keyboard-operable 3D distance, area and height measurement on a scene.
 * Points are typed in or taken from the ground at the centre of the view; the measured line is drawn
 * into the attached viewer, and every result states its CRS and vertical datum, and says when missing
 * heights make it non-authoritative.
 */

import {
  type CesiumEntityCollectionLike,
  type SceneAnalysisOverlay,
  type SceneAnalysisPosition,
  type SceneMeasurement,
  measureScenePositions,
  renderMeasurement,
} from "../scene-workspace/analysis-widgets.js";
import { HONUA_MEASURE_AREA_UNITS, HONUA_MEASURE_DISTANCE_UNITS } from "./measurement-units.js";
import {
  type HonuaSceneMeasurementMessages,
  SCENE_MEASUREMENT_MINIMUM_POINTS,
  type SceneMeasurementControls,
  type SceneMeasurementMode,
  renderSceneMeasurementPanel,
  sceneMeasurementText,
  updateSceneMeasurementPanel,
} from "./scene-measurement-view.js";
import type { HonuaMeasureAreaUnit, HonuaMeasureDistanceUnit } from "./types.js";

export type { HonuaSceneMeasurementMessages, SceneMeasurementMode } from "./scene-measurement-view.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

const DEGREES_PER_HALF_TURN = 180;
const RADIANS_TO_DEGREES = DEGREES_PER_HALF_TURN / Math.PI;
const MAX_LONGITUDE = DEGREES_PER_HALF_TURN;
const MAX_LATITUDE = 90;
const RERENDER_ATTRIBUTES = new Set(["label"]);
const MODES: readonly SceneMeasurementMode[] = ["distance", "area", "height"];

/** The parts of a Cesium `Viewer` the measurement draws into and picks the view centre from. */
export interface SceneMeasurementViewer {
  readonly entities: CesiumEntityCollectionLike;
  readonly camera: { getPickRay(windowPosition: { readonly x: number; readonly y: number }): unknown };
  readonly scene: {
    readonly canvas: { readonly clientWidth: number; readonly clientHeight: number };
    readonly globe: {
      /** `false` while terrain tiles are still loading, when the picked ground is a coarse approximation. */
      readonly tilesLoaded?: boolean;
      pick(ray: unknown, scene: unknown): unknown;
      readonly ellipsoid: {
        cartesianToCartographic(
          cartesian: unknown,
        ): { longitude: number; latitude: number; height: number } | undefined;
      };
    };
  };
}

export interface HonuaSceneMeasurementChangeDetail {
  readonly mode: SceneMeasurementMode;
  readonly positions: readonly SceneAnalysisPosition[];
  /** Present once the mode has enough points. */
  readonly measurement?: SceneMeasurement;
  /** The announced result text. */
  readonly text: string;
  /** Why the viewer rejected the drawing; the measurement is still reported. */
  readonly renderError?: unknown;
}

/** Ground position under the centre of the view, or `undefined` when the centre shows sky or no loaded ground. */
export function pickSceneViewCentre(viewer: SceneMeasurementViewer): SceneAnalysisPosition | undefined {
  const { canvas, globe } = viewer.scene;
  const ray = viewer.camera.getPickRay({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
  const hit = ray === undefined ? undefined : globe.pick(ray, viewer.scene);
  const cartographic = hit === undefined ? undefined : globe.ellipsoid.cartesianToCartographic(hit);
  if (!cartographic) return undefined;
  return {
    longitude: cartographic.longitude * RADIANS_TO_DEGREES,
    latitude: cartographic.latitude * RADIANS_TO_DEGREES,
    height: cartographic.height,
  };
}

function validPosition(position: SceneAnalysisPosition): boolean {
  const { longitude, latitude, height } = position;
  return (
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= MAX_LONGITUDE &&
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= MAX_LATITUDE &&
    (height === undefined || Number.isFinite(height))
  );
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export class HonuaSceneMeasurementElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "mode", "unit", "area-unit", "locale"];
  }

  #viewer: SceneMeasurementViewer | undefined;
  #messages: HonuaSceneMeasurementMessages = {};
  #controls: SceneMeasurementControls | undefined;
  #positions: readonly SceneAnalysisPosition[] = [];
  #overlay: SceneAnalysisOverlay | undefined;
  #drawing = 0;

  /** Scene viewer the measured line is drawn into and the view centre is picked from. */
  public get viewer(): SceneMeasurementViewer | undefined {
    return this.#viewer;
  }

  public set viewer(viewer: SceneMeasurementViewer | undefined) {
    if (viewer === this.#viewer) return;
    this.#clearOverlay();
    this.#viewer = viewer;
    this.#measure();
  }

  public get messages(): HonuaSceneMeasurementMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaSceneMeasurementMessages | undefined) {
    this.#messages = messages ?? {};
    this.#render();
  }

  public get mode(): SceneMeasurementMode {
    return oneOf(this.getAttribute("mode"), MODES, "distance");
  }

  public set mode(mode: SceneMeasurementMode) {
    this.setAttribute("mode", mode);
  }

  public get positions(): readonly SceneAnalysisPosition[] {
    return this.#positions;
  }

  /** Replace every point; an invalid point rejects the whole list. */
  public set positions(positions: readonly SceneAnalysisPosition[]) {
    if (!positions.every(validPosition)) throw new RangeError("Every scene measurement point needs a valid position.");
    this.#positions = Object.freeze(positions.map((position) => ({ ...position })));
    this.#measure();
  }

  /** The current measurement, once the mode has enough points. */
  public get measurement(): SceneMeasurement | undefined {
    return this.#positions.length >= SCENE_MEASUREMENT_MINIMUM_POINTS[this.mode]
      ? measureScenePositions(this.#positions, this.mode)
      : undefined;
  }

  public addPosition(position: SceneAnalysisPosition): void {
    this.positions = [...this.#positions, position];
  }

  /** Add the loaded ground under the view centre; returns it, or `undefined` (with an alert) when there is none yet. */
  public addViewCentre(): SceneAnalysisPosition | undefined {
    const viewer = this.#viewer;
    if (!viewer) return this.#alert(this.#messages.noViewer ?? "Attach a scene viewer first.");
    if (viewer.scene.globe.tilesLoaded === false) {
      return this.#alert(this.#messages.groundLoading ?? "The ground is still loading; try again once it has drawn.");
    }
    const position = pickSceneViewCentre(viewer);
    if (!position)
      return this.#alert(this.#messages.noGround ?? "No ground at the centre of the view to measure from.");
    this.addPosition(position);
    return position;
  }

  public removeLastPosition(): void {
    this.positions = this.#positions.slice(0, -1);
  }

  public clear(): void {
    this.positions = [];
  }

  public connectedCallback(): void {
    this.#render();
  }

  public disconnectedCallback(): void {
    this.#clearOverlay();
    this.#controls = undefined;
  }

  public attributeChangedCallback(name: string): void {
    if (RERENDER_ATTRIBUTES.has(name)) this.#render();
    else this.#measure();
  }

  #render(): void {
    if (!this.isConnected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) return;
    const label = this.getAttribute("label") ?? this.#messages.label ?? "Scene measurement";
    this.#controls = renderSceneMeasurementPanel(this.shadowRoot, label, this.#messages);
    this.#bindControls(this.#controls);
    this.#measure();
  }

  #bindControls(controls: SceneMeasurementControls): void {
    controls.mode.addEventListener("change", () => this.setAttribute("mode", controls.mode.value));
    controls.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#addTypedPoint(controls);
    });
    controls.viewCentre.addEventListener("click", () => this.addViewCentre());
    controls.removeLast.addEventListener("click", () => this.removeLastPosition());
    controls.clear.addEventListener("click", () => this.clear());
  }

  #addTypedPoint(controls: SceneMeasurementControls): void {
    const height = controls.height.value.trim();
    const position = {
      longitude: controls.longitude.valueAsNumber,
      latitude: controls.latitude.valueAsNumber,
      ...(height === "" ? {} : { height: Number(height) }),
    };
    if (!validPosition(position)) {
      this.#alert(this.#messages.invalidPoint ?? "Enter a longitude from -180 to 180 and a latitude from -90 to 90.");
      return;
    }
    this.addPosition(position);
    controls.form.reset();
    controls.longitude.focus();
  }

  #alert(message: string): undefined {
    if (this.#controls) this.#controls.error.textContent = message;
    return undefined;
  }

  #measure(): void {
    if (!this.isConnected || !this.#controls) return;
    const reading = {
      mode: this.mode,
      positions: this.#positions,
      measurement: this.measurement,
      unit: oneOf<HonuaMeasureDistanceUnit>(this.getAttribute("unit"), HONUA_MEASURE_DISTANCE_UNITS, "auto"),
      areaUnit: oneOf<HonuaMeasureAreaUnit>(this.getAttribute("area-unit"), HONUA_MEASURE_AREA_UNITS, "auto"),
      canPickViewCentre: this.#viewer !== undefined,
      locale: this.getAttribute("locale"),
    };
    this.#controls.error.textContent = "";
    updateSceneMeasurementPanel(this.#controls, reading, this.#messages);
    const detail = {
      mode: reading.mode,
      positions: reading.positions,
      text: sceneMeasurementText(reading, this.#messages),
      ...(reading.measurement ? { measurement: reading.measurement } : {}),
    };
    void this.#draw(detail);
  }

  /** Replace the drawn overlay, then report; a later change supersedes a drawing still in flight. */
  async #draw(detail: HonuaSceneMeasurementChangeDetail): Promise<void> {
    const drawing = ++this.#drawing;
    this.#clearOverlay();
    const viewer = this.#viewer;
    if (!viewer || !detail.measurement) {
      this.#dispatch(detail);
      return;
    }
    try {
      const overlay = await renderMeasurement(viewer.entities, detail.measurement);
      if (drawing !== this.#drawing || viewer !== this.#viewer || !this.isConnected) {
        overlay.remove();
        return;
      }
      this.#overlay = overlay;
      this.#dispatch(detail);
    } catch (renderError) {
      if (drawing === this.#drawing) this.#dispatch({ ...detail, renderError });
    }
  }

  #clearOverlay(): void {
    this.#overlay?.remove();
    this.#overlay = undefined;
  }

  #dispatch(detail: HonuaSceneMeasurementChangeDetail): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(
      new globalDom.CustomEvent("honua-scene-measurement-change", { bubbles: true, composed: true, detail }),
    );
  }
}

declare global {
  interface HTMLElementEventMap {
    "honua-scene-measurement-change": CustomEvent<HonuaSceneMeasurementChangeDetail>;
  }
}
