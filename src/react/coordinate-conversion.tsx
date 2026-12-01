/**
 * React bindings for coordinate conversion: {@link useCoordinateConversion}
 * converts in render with the framework-neutral core, and
 * {@link HonuaCoordinateConversion} renders the `<honua-coordinate-conversion>`
 * element, which the app registers once with `defineHonuaWebComponents()` from
 * `@honua/app-platform/web-components`.
 *
 * @module
 */

import { type ReactNode, createElement, useEffect, useMemo, useRef } from "react";

import {
  type HonuaCoordinateConversionRequest,
  type HonuaCoordinateConversionResult,
  type HonuaCoordinateSystems,
  type HonuaCoordinateTextFormat,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "../coordinates/index.js";
import {
  HONUA_COORDINATE_CHANGE_EVENT,
  type HonuaCoordinateChangeDetail,
  type HonuaCoordinateConversionMessages,
} from "../coordinates/conversion-panel.js";

const BUILT_IN_SYSTEMS = createHonuaCoordinateSystems();

/** Convert during render; the result is recomputed only when the request changes. */
export function useCoordinateConversion(
  request: HonuaCoordinateConversionRequest,
  systems: HonuaCoordinateSystems = BUILT_IN_SYSTEMS,
): HonuaCoordinateConversionResult {
  const { sourceCrs, targetCrs, precision, format, input } = request;
  const inputKey = typeof input === "string" ? `text:${input}` : `pos:${input.x},${input.y}`;
  // Tag by input representation so switching between `{ x: 1, y: 2 }` and `"1,2"` reconverts.
  return useMemo(
    () => convertCoordinate(request, systems),
    [sourceCrs, targetCrs, precision, format, inputKey, systems],
  );
}

/** Props for {@link HonuaCoordinateConversion}; each maps to the element attribute or property of the same meaning. */
export interface HonuaCoordinateConversionProps {
  readonly sourceCrs?: string;
  readonly targetCrs: string;
  /** Decimal places of the output; required, never defaulted. */
  readonly precision: number;
  readonly format?: HonuaCoordinateTextFormat;
  /** Id of the `<honua-map>` whose points the element follows. */
  readonly mapId?: string;
  /** Space-separated `click`, `pointer` and `center`. */
  readonly follow?: string;
  readonly exploration?: string;
  readonly label?: string;
  readonly systems?: HonuaCoordinateSystems;
  readonly messages?: HonuaCoordinateConversionMessages;
  readonly onChange?: (detail: HonuaCoordinateChangeDetail) => void;
}

type ConversionHost = HTMLElement & {
  systems?: HonuaCoordinateSystems;
  messages?: HonuaCoordinateConversionMessages;
};

function attributesFor(props: HonuaCoordinateConversionProps): Record<string, string> {
  const named: Array<[string, string | number | undefined]> = [
    ["source-crs", props.sourceCrs],
    ["target-crs", props.targetCrs],
    ["precision", props.precision],
    ["format", props.format],
    ["for", props.mapId],
    ["follow", props.follow],
    ["exploration", props.exploration],
    ["label", props.label],
  ];
  return Object.fromEntries(named.filter(([, value]) => value !== undefined).map(([name, value]) => [name, String(value)]));
}

/** Render `<honua-coordinate-conversion>` with its properties and change event wired to props. */
export function HonuaCoordinateConversion(props: HonuaCoordinateConversionProps): ReactNode {
  const ref = useRef<ConversionHost | null>(null);
  const { systems, messages, onChange } = props;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (systems) element.systems = systems;
    if (messages) element.messages = messages;
  }, [systems, messages]);

  useEffect(() => {
    const element = ref.current;
    if (!element || !onChange) return;
    const listener = (event: Event) => onChange((event as CustomEvent<HonuaCoordinateChangeDetail>).detail);
    element.addEventListener(HONUA_COORDINATE_CHANGE_EVENT, listener);
    return () => element.removeEventListener(HONUA_COORDINATE_CHANGE_EVENT, listener);
  }, [onChange]);

  return createElement("honua-coordinate-conversion", { ref, ...attributesFor(props) });
}
