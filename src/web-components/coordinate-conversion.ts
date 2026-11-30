/**
 * `<honua-coordinate-conversion>`: converts a typed, pasted or map-picked
 * coordinate between named coordinate systems at an explicit precision, and
 * refuses in words whatever it cannot convert exactly as asked.
 *
 * ```html
 * <honua-map id="map"></honua-map>
 * <honua-coordinate-conversion for="map" follow="click" source-crs="EPSG:4326"
 *   target-crs="EPSG:3857" precision="2"></honua-coordinate-conversion>
 * ```
 *
 * Attributes: `source-crs` (the system typed text, and a position with no
 * system of its own, is read in), `target-crs`, `precision` (decimal places;
 * never defaulted), `format` (`decimal` or `dms`), `for` (the map whose
 * points it follows), `follow` (space-separated `click`, `pointer`, `center`)
 * and `label`. A map point is longitude and latitude on WGS 84, so it is read
 * as `CRS:84` whatever `source-crs` says. With an `exploration` attribute and
 * `follow="center"` it shows the centre of the shared extent.
 *
 * @module
 */

import { HTMLElementBase, globalDom, rootEventTarget } from "../controls/element-utils.js";
import {
  HONUA_COORDINATE_CHANGE_EVENT,
  type HonuaCoordinateChangeDetail,
  type HonuaCoordinateConversionMessages,
  type HonuaCoordinateOrigin,
} from "../coordinates/conversion-panel.js";
import {
  type HonuaCoordinateConversionResult,
  type HonuaCoordinateSystems,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "../coordinates/conversion.js";
import { coordinateAxisNames } from "../coordinates/coordinate-text.js";
import { CRS84, type HonuaCoordinatePosition } from "../coordinates/reference-systems.js";
import type { HonuaExtent } from "../core/types.js";
import {
  renderCoordinateConversionResult,
  renderCoordinateConversionShell,
  writeCoordinateConversionStatus,
} from "./coordinate-conversion-view.js";

export {
  HONUA_COORDINATE_CHANGE_EVENT,
  type HonuaCoordinateChangeDetail,
  type HonuaCoordinateConversionMessages,
  type HonuaCoordinateOrigin,
} from "../coordinates/conversion-panel.js";

/** A position together with the system it is written in. */
export interface HonuaCoordinateInput {
  readonly position: HonuaCoordinatePosition;
  /** Omit only when `source-crs` names the system. */
  readonly crs?: string;
}

const MAP_EVENTS = { click: "honua-map-click", pointer: "honua-map-hover" } as const;
const OBSERVED = ["label", "source-crs", "target-crs", "precision", "format", "for", "follow"];

function lngLatOf(event: Event): HonuaCoordinatePosition | undefined {
  const lngLat = (event as CustomEvent<{ lngLat?: unknown }>).detail?.lngLat;
  if (!Array.isArray(lngLat) || typeof lngLat[0] !== "number" || typeof lngLat[1] !== "number") return undefined;
  return { x: lngLat[0], y: lngLat[1] };
}

/** The system an extent names, if it names one. */
function extentCrs(extent: HonuaExtent): string | undefined {
  const reference = extent.spatialReference;
  const wkid = reference?.latestWkid ?? reference?.wkid;
  return wkid === undefined ? undefined : `EPSG:${wkid}`;
}

export class HonuaCoordinateConversionElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return OBSERVED;
  }

  #systems: HonuaCoordinateSystems = createHonuaCoordinateSystems();
  #messages: HonuaCoordinateConversionMessages = {};
  #result: HonuaCoordinateConversionResult | undefined;
  #lastInput: { readonly input: string | HonuaCoordinateInput; readonly origin: HonuaCoordinateOrigin } | undefined;
  #stopListening: (() => void) | undefined;

  /** The systems and transforms conversions may use; defaults to the built-in exact ones. */
  public get systems(): HonuaCoordinateSystems {
    return this.#systems;
  }

  public set systems(systems: HonuaCoordinateSystems | undefined) {
    this.#systems = systems ?? createHonuaCoordinateSystems();
    this.#renderShell();
    this.#reconvert();
  }

  public get messages(): HonuaCoordinateConversionMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaCoordinateConversionMessages | undefined) {
    this.#messages = messages ?? {};
    this.#renderShell();
  }

  /** The latest conversion or refusal, if any. */
  public get result(): HonuaCoordinateConversionResult | undefined {
    return this.#result;
  }

  public connectedCallback(): void {
    this.#renderShell();
    this.#listen();
  }

  public disconnectedCallback(): void {
    this.#stopListening?.();
    this.#stopListening = undefined;
  }

  public attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;
    if (name === "for" || name === "follow") this.#listen();
    this.#renderShell();
    this.#reconvert();
  }

  /** Convert text written in the `source-crs` axis order. */
  public convertText(text: string): HonuaCoordinateConversionResult {
    return this.#convert(text, "input");
  }

  /** Convert a position; `crs` names its system, else `source-crs` does. */
  public convertPosition(input: HonuaCoordinateInput, origin: HonuaCoordinateOrigin = "position") {
    return this.#convert(input, origin);
  }

  /** Follow the centre of a shared extent, read in the system the extent names. */
  public followExtent(extent: HonuaExtent | undefined): void {
    if (!extent || !this.#follows("center")) return;
    const position = { x: (extent.xmin + extent.xmax) / 2, y: (extent.ymin + extent.ymax) / 2 };
    const crs = extentCrs(extent);
    this.#convert({ position, ...(crs ? { crs } : {}) }, "center");
  }

  /** Copy the converted text; the outcome is announced either way. */
  public async copy(): Promise<boolean> {
    const root = this.shadowRoot;
    const text = this.#result?.status === "converted" ? this.#result.text : undefined;
    if (!root || text === undefined) return false;
    try {
      const clipboard = globalDom.navigator?.clipboard;
      if (!clipboard) throw new Error("the clipboard is not available here");
      await clipboard.writeText(text);
      writeCoordinateConversionStatus(root, this.#messages.copied ?? "Copied.");
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      writeCoordinateConversionStatus(
        root,
        this.#messages.copyFailed?.(reason) ?? `Copy failed (${reason}); select the result and copy it.`,
      );
      return false;
    }
  }

  #follows(kind: "click" | "pointer" | "center"): boolean {
    return (this.getAttribute("follow") ?? "click").split(" ").includes(kind);
  }

  #precision(): number | undefined {
    const value = this.getAttribute("precision");
    return value === null || value.trim() === "" ? undefined : Number(value);
  }

  #convert(input: string | HonuaCoordinateInput, origin: HonuaCoordinateOrigin): HonuaCoordinateConversionResult {
    this.#lastInput = { input, origin };
    const precision = this.#precision();
    const format = this.getAttribute("format") === "dms" ? "dms" : "decimal";
    const sourceCrs =
      typeof input === "string" ? this.getAttribute("source-crs") : (input.crs ?? this.getAttribute("source-crs"));
    const result = convertCoordinate(
      {
        ...(sourceCrs ? { sourceCrs } : {}),
        ...(this.getAttribute("target-crs") ? { targetCrs: this.getAttribute("target-crs") ?? "" } : {}),
        ...(precision === undefined ? {} : { precision }),
        format,
        input: typeof input === "string" ? input : input.position,
      },
      this.#systems,
    );
    this.#result = result;
    if (this.shadowRoot) renderCoordinateConversionResult(this.shadowRoot, result, this.#messages);
    this.dispatchEvent(
      new CustomEvent<HonuaCoordinateChangeDetail>(HONUA_COORDINATE_CHANGE_EVENT, {
        bubbles: true,
        composed: true,
        detail: { origin, result },
      }),
    );
    return result;
  }

  #reconvert(): void {
    const last = this.#lastInput;
    if (last) this.#convert(last.input, last.origin);
  }

  #listen(): void {
    this.#stopListening?.();
    const target = rootEventTarget(this);
    const mapId = this.getAttribute("for");
    if (!target || !mapId) return;
    const followed = (["click", "pointer"] as const).filter((kind) => this.#follows(kind));
    const listeners = followed.map((kind) => {
      const listener = (event: Event): void => {
        if ((event.target as Element | null)?.id !== mapId) return;
        const position = lngLatOf(event);
        if (position) this.#convert({ position, crs: CRS84 }, kind);
      };
      target.addEventListener(MAP_EVENTS[kind], listener);
      return () => target.removeEventListener(MAP_EVENTS[kind], listener);
    });
    this.#stopListening = () => {
      for (const stop of listeners) stop();
    };
  }

  #systemLabel(attribute: "source-crs" | "target-crs"): { label: string; axes: string } {
    const id = this.getAttribute(attribute);
    const system = id ? this.#systems.resolve(id) : undefined;
    if (!system) return { label: id ?? "no coordinate system chosen", axes: "" };
    return { label: `${system.label} (${system.id})`, axes: coordinateAxisNames(system).join(", ") };
  }

  #renderShell(): void {
    if (!this.isConnected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const root = this.shadowRoot;
    if (!root) return;
    const input = root.querySelector<HTMLInputElement>("[data-input]");
    const hadFocus = root.activeElement === input && input !== null;
    const source = this.#systemLabel("source-crs");
    const target = this.#systemLabel("target-crs");
    const messages = this.#messages;
    renderCoordinateConversionShell(root, {
      label: messages.label ?? this.getAttribute("label") ?? "Coordinate conversion",
      inputLabel:
        messages.inputLabel?.(source.label, source.axes) ??
        `Coordinate in ${source.label}${source.axes ? `, as ${source.axes}` : ""}`,
      resultLabel:
        messages.resultLabel?.(target.label, target.axes) ??
        `In ${target.label}${target.axes ? `, as ${target.axes}` : ""}:`,
      convert: messages.convert ?? "Convert",
      copy: messages.copy ?? "Copy",
      inputValue: input?.value ?? "",
    });
    this.#bindShell(root);
    renderCoordinateConversionResult(root, this.#result, messages);
    if (hadFocus) root.querySelector<HTMLInputElement>("[data-input]")?.focus();
  }

  #bindShell(root: ShadowRoot): void {
    root.querySelector("[data-form]")?.addEventListener("submit", (event) => {
      event.preventDefault();
      this.convertText(root.querySelector<HTMLInputElement>("[data-input]")?.value ?? "");
    });
    root.querySelector("[data-copy]")?.addEventListener("click", () => void this.copy());
  }
}

/** Register `<honua-coordinate-conversion>` once. */
export function defineHonuaCoordinateConversion(registry = globalDom.customElements): void {
  if (registry && !registry.get("honua-coordinate-conversion")) {
    registry.define("honua-coordinate-conversion", HonuaCoordinateConversionElement);
  }
}
