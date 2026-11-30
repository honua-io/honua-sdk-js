/**
 * The contract the coordinate conversion element and its React binding share:
 * the change event, where a coordinate came from, and the replaceable text.
 *
 * @module
 */

import type { HonuaCoordinateConversionResult } from "./conversion.js";

export const HONUA_COORDINATE_CHANGE_EVENT = "honua-coordinate-change";

/** Where the converted coordinate came from. */
export type HonuaCoordinateOrigin = "input" | "click" | "pointer" | "center" | "position";

export interface HonuaCoordinateChangeDetail {
  readonly origin: HonuaCoordinateOrigin;
  readonly result: HonuaCoordinateConversionResult;
}

/** Replaceable user-visible text. */
export interface HonuaCoordinateConversionMessages {
  readonly label?: string;
  /** Label of the input field, given the source system's label and its axis names. */
  readonly inputLabel?: (systemLabel: string, axes: string) => string;
  readonly convert?: string;
  readonly copy?: string;
  readonly copied?: string;
  readonly copyFailed?: (reason: string) => string;
  readonly idle?: string;
  /** Heading of the result, given the target system's label and its axis names. */
  readonly resultLabel?: (systemLabel: string, axes: string) => string;
  /** Override the wording of a refusal; the default is the conversion's own message. */
  readonly refusal?: (code: string, message: string) => string;
}
