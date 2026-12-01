import type {
  HonuaComponentStatus,
  HonuaMeasureChangeDetail,
  HonuaMeasureControlMessages,
  HonuaMeasureMode,
} from "../types.js";
import { HonuaElementBase } from "./base.js";
import { bindDataAttributeClicks, renderModeControlPanelHtml } from "./control-panel.js";

const MEASURE_MODES: readonly HonuaMeasureMode[] = ["off", "distance", "area"];
const DEFAULT_EMPTY_MESSAGE =
  "Measurement is disabled because no geometry provider is configured. Pass a `measurementGeometry` provider to the controller to enable distance and area measuring.";
const DEFAULT_UNSUPPORTED_MESSAGE =
  "Measurement requires a geometry provider. Configure `measurementGeometry` on the controller to enable measuring.";

/**
 * `<honua-measure-control>` renders distance/area measuring modes.
 *
 * The control is only interactive when the controller has a measurement
 * geometry provider configured (`measurementGeometry` on
 * {@link CreateHonuaWebComponentControllerOptions}). Without one — for example
 * the bare in-memory controller — the modes render disabled with a "configure
 * a provider" affordance, by design: the SDK does not bundle a drawing backend.
 */
export class HonuaMeasureControlElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaMeasureControlMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "label"];
  }

  #mode: HonuaMeasureMode = "off";

  protected controllerChanged(): void {
    this.render();
  }

  protected render(): void {
    const enabled = this.controller?.canMeasure() ?? false;
    this.setShadowHtml(
      renderModeControlPanelHtml({
        label: this.getAttribute("label") ?? "Measure",
        modes: MEASURE_MODES,
        activeMode: this.#mode,
        dataAttribute: "data-measure-mode",
        availability: enabled ? "enabled" : "disabled",
        ...(this.messages.status ? { statusMessages: this.messages.status } : {}),
        ...(this.messages.actionLabels ? { actionLabels: this.messages.actionLabels } : {}),
        emptyMessage: this.messages.empty ?? DEFAULT_EMPTY_MESSAGE,
      }),
    );
    if (!enabled) return;
    bindDataAttributeClicks(this.shadowRoot, "data-measure-mode", (mode) => {
      void this.setMode((mode || "off") as HonuaMeasureMode);
    });
  }

  private async setMode(mode: HonuaMeasureMode): Promise<void> {
    this.#mode = mode;
    const detail = this.controller
      ? await this.controller.setMeasureMode(mode)
      : {
          mode,
          status: "unsupported" as HonuaComponentStatus,
          message: this.messages.unsupportedMessage ?? DEFAULT_UNSUPPORTED_MESSAGE,
        };
    this.dispatchTypedEvent<HonuaMeasureChangeDetail>("honua-measure-change", detail);
    this.render();
  }
}
