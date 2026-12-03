/**
 * {@link HonuaPopup} — declaratively bind a runtime popup to a layer inside a
 * {@link HonuaMap}. The binding is removed on unmount (StrictMode-safe).
 *
 * Requires the enclosing `HonuaMap` to have a `popupFactory` — `HonuaMap`
 * defaults one from its maplibre module, so this works out of the box.
 *
 * @module
 */

import { type ReactNode, useEffect, useRef } from "react";

import type { HonuaMapDocumentPopupBinding } from "../runtime/index.js";
import { useMapRuntime } from "./hooks.js";

/** Props for {@link HonuaPopup}. */
export interface HonuaPopupProps {
  /** The layer id whose feature clicks open the popup. */
  layer: string;
  /** Optional popup binding (source id, title, template, field). */
  binding?: HonuaMapDocumentPopupBinding;
  /** Called if binding the popup throws (e.g. no `popupFactory` configured). */
  onError?: (error: unknown) => void;
}

/**
 * Bind a click-to-open popup to a layer in the enclosing `HonuaMap`. Must be
 * rendered inside a {@link HonuaMap}; renders nothing itself.
 */
export function HonuaPopup({ layer, binding, onError }: HonuaPopupProps): ReactNode {
  const runtime = useMapRuntime();
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!runtime) return;
    let handle: { remove(): void } | undefined;
    try {
      handle = runtime.bindPopup(layer, binding);
    } catch (error) {
      onErrorRef.current?.(error);
    }
    return () => {
      handle?.remove();
    };
  }, [runtime, layer, binding]);

  return null;
}
