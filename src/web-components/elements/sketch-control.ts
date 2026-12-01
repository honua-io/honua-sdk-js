import {
  type SnapScreenPoint,
  type SnappingConfig,
  createSnapIndex,
  resolveSnapCandidate,
  resolveSnappingConfig,
} from "../../contract/edit-snapping.js";
import type {
  HonuaComponentStatus,
  HonuaSketchChangeDetail,
  HonuaSketchControlMessages,
  HonuaSketchMode,
} from "../types.js";
import { HonuaElementBase } from "./base.js";
import { bindDataAttributeClicks, renderModeControlPanelHtml } from "./control-panel.js";

/**
 * Snapping for `<honua-sketch-control>`: the canonical {@link SnappingConfig},
 * with `distance` accepted as an alias of `tolerance` (pixels). Snapping is
 * off unless `enabled` is true.
 */
type HonuaSketchSnappingOptions = Partial<SnappingConfig> & { distance?: number };

const SKETCH_SNAP_SOURCE_ID = "sketch";
const SKETCH_SNAP_FEATURE_ID = "vertices";
const SKETCH_MODES: readonly HonuaSketchMode[] = ["off", "point", "line", "polygon"];
const DEFAULT_EMPTY_MESSAGE =
  "Sketching is disabled because no geometry provider is configured. Pass a `sketchGeometry` provider to the controller to enable point, line, and polygon drawing.";
const DEFAULT_UNSUPPORTED_MESSAGE =
  "Sketching requires a geometry provider. Configure `sketchGeometry` on the controller to enable drawing.";

const screenSpace = (position: readonly [number, number]): SnapScreenPoint => ({ x: position[0], y: position[1] });

/**
 * `<honua-sketch-control>` renders point/line/polygon drawing modes.
 *
 * Like {@link HonuaMeasureControlElement}, the control is only interactive when
 * the controller has a sketch geometry provider configured (`sketchGeometry` on
 * {@link CreateHonuaWebComponentControllerOptions}). Without one the modes
 * render disabled with a "configure a provider" affordance.
 */
export class HonuaSketchControlElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaSketchControlMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "label"];
  }

  #mode: HonuaSketchMode = "off";
  #vertices: Array<[number, number]> = [];
  readonly #sketchSnapIndex = createSnapIndex();
  #snappingOptions: HonuaSketchSnappingOptions | undefined;
  #snappingAssigned = false;
  #snappingConfig: SnappingConfig = resolveSnappingConfig({ enabled: false });

  public get snappingOptions(): HonuaSketchSnappingOptions | undefined {
    return this.#snappingOptions;
  }

  public set snappingOptions(options: HonuaSketchSnappingOptions | undefined) {
    this.#snappingOptions = options;
    this.#snappingAssigned = true;
    const { distance, ...config } = options ?? {};
    this.#snappingConfig = resolveSnappingConfig({
      ...config,
      enabled: options?.enabled === true,
      ...(config.tolerance === undefined && distance !== undefined ? { tolerance: distance } : {}),
    });
    this.#forwardSnapping();
  }

  /**
   * Places a vertex (screen pixels), snapping it to the vertices and edges
   * already placed in this sketch through the shared snapping engine.
   */
  public addVertex(pointer: SnapScreenPoint): { x: number; y: number } {
    const position: [number, number] = [pointer.x, pointer.y];
    const resolution = resolveSnapCandidate(
      this.#sketchSnapIndex,
      { point: pointer, position, project: screenSpace },
      this.#snappingConfig,
    );
    const placed: [number, number] = resolution.candidate
      ? [resolution.candidate.position[0], resolution.candidate.position[1]]
      : position;
    this.#vertices.push(placed);
    this.#sketchSnapIndex.upsertFeature(SKETCH_SNAP_SOURCE_ID, {
      id: SKETCH_SNAP_FEATURE_ID,
      geometry: { type: "LineString", coordinates: this.#vertices },
    });
    return { x: placed[0], y: placed[1] };
  }

  protected controllerChanged(): void {
    this.#forwardSnapping();
    this.render();
  }

  #forwardSnapping(): void {
    if (!this.#snappingAssigned) return;
    this.controller?.setSketchSnapping?.(this.#snappingConfig);
  }

  protected render(): void {
    const enabled = this.controller?.canSketch() ?? false;
    this.setShadowHtml(
      renderModeControlPanelHtml({
        label: this.getAttribute("label") ?? "Sketch",
        modes: SKETCH_MODES,
        activeMode: this.#mode,
        dataAttribute: "data-sketch-mode",
        availability: enabled ? "enabled" : "disabled",
        ...(this.messages.status ? { statusMessages: this.messages.status } : {}),
        ...(this.messages.actionLabels ? { actionLabels: this.messages.actionLabels } : {}),
        emptyMessage: this.messages.empty ?? DEFAULT_EMPTY_MESSAGE,
      }),
    );
    if (!enabled) return;
    bindDataAttributeClicks(this.shadowRoot, "data-sketch-mode", (mode) => {
      void this.setMode((mode || "off") as HonuaSketchMode);
    });
  }

  private async setMode(mode: HonuaSketchMode): Promise<void> {
    this.#mode = mode;
    const detail = this.controller
      ? await this.controller.setSketchMode(mode)
      : {
          mode,
          status: "unsupported" as HonuaComponentStatus,
          message: this.messages.unsupportedMessage ?? DEFAULT_UNSUPPORTED_MESSAGE,
        };
    this.dispatchTypedEvent<HonuaSketchChangeDetail<T>>("honua-sketch-change", detail);
    this.render();
  }
}
