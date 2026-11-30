/**
 * Reading and writing coordinate text in a system's own axis order.
 *
 * Reading accepts two plain numbers in axis order, or, for geographic
 * systems, two components that each carry a hemisphere letter (N, S, E, W)
 * in decimal degrees or degrees, minutes and seconds. Anything else is
 * refused with a reason; a value is never reordered, wrapped or clamped.
 * The scanner is a single left-to-right pass with no regular expressions.
 *
 * @module
 */

import { HonuaSdkError } from "../core/error-envelope.js";
import type { HonuaCoordinatePosition, HonuaCoordinateReferenceSystem } from "./reference-systems.js";

export type HonuaCoordinateTextFormat = "decimal" | "dms";

type Mark = "degrees" | "minutes" | "seconds";

interface NumberToken {
  readonly kind: "number";
  readonly value: number;
  readonly negative: boolean;
  readonly mark?: Mark;
}

type Token =
  | NumberToken
  | { readonly kind: "hemisphere"; readonly letter: "N" | "S" | "E" | "W" }
  | { kind: "separator" };

interface Component {
  readonly numbers: NumberToken[];
  hemisphere?: "N" | "S" | "E" | "W";
}

/** Why text could not be read as a coordinate. */
export class HonuaCoordinateTextError extends HonuaSdkError {
  public readonly name = "HonuaCoordinateTextError";

  public constructor(message: string) {
    super("core.coordinate.invalid-text", message);
  }
}

/** Symbols only: letter marks would collide with the S and E hemispheres. */
const MARKS: Readonly<Record<string, Mark>> = {
  "°": "degrees",
  º: "degrees",
  "'": "minutes",
  "′": "minutes",
  '"': "seconds",
  "″": "seconds",
};

const HEMISPHERES = new Set(["N", "S", "E", "W"]);
const MINUTES_PER_DEGREE = 60;
const SECONDS_PER_DEGREE = 3600;
const SEPARATORS = new Set([",", ";"]);

function isDigit(character: string): boolean {
  return character >= "0" && character <= "9";
}

/** Read the number starting at `start`; returns it and the index after it. */
function readNumber(text: string, start: number): { token: NumberToken; end: number } {
  let index = start;
  const negative = text[index] === "-";
  if (text[index] === "-" || text[index] === "+") index += 1;
  const digitsStart = index;
  while (index < text.length && (isDigit(text[index] ?? "") || text[index] === ".")) index += 1;
  const digits = text.slice(digitsStart, index);
  const value = Number(digits);
  if (digits === "" || digits === "." || !Number.isFinite(value)) {
    throw new HonuaCoordinateTextError(`"${text.slice(start, index + 1)}" is not a number.`);
  }
  const mark = MARKS[text[index] ?? ""];
  return { token: { kind: "number", value, negative, ...(mark ? { mark } : {}) }, end: mark ? index + 1 : index };
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    const upper = character.toUpperCase();
    if (character.trim() === "") index += 1;
    else if (SEPARATORS.has(character)) {
      tokens.push({ kind: "separator" });
      index += 1;
    } else if (HEMISPHERES.has(upper)) {
      tokens.push({ kind: "hemisphere", letter: upper as "N" | "S" | "E" | "W" });
      index += 1;
    } else if (isDigit(character) || character === "-" || character === "+" || character === ".") {
      const { token, end } = readNumber(text, index);
      tokens.push(token);
      index = end;
    } else throw new HonuaCoordinateTextError(`Unexpected "${character}" in "${text}".`);
  }
  return tokens;
}

/** Group tokens into components: a separator, a suffix hemisphere or a new degrees value closes one. */
function components(tokens: readonly Token[]): Component[] {
  const groups: Component[] = [];
  let current: Component = { numbers: [] };
  const close = (): void => {
    if (current.numbers.length > 0 || current.hemisphere) groups.push(current);
    current = { numbers: [] };
  };
  const addHemisphere = (letter: "N" | "S" | "E" | "W"): void => {
    if (current.numbers.length > 0 && !current.hemisphere) {
      current.hemisphere = letter;
      close();
      return;
    }
    close();
    current.hemisphere = letter;
  };
  const addNumber = (token: NumberToken): void => {
    if (token.mark === "degrees" && current.numbers.length > 0) close();
    current.numbers.push(token);
  };
  for (const token of tokens) {
    if (token.kind === "separator") close();
    else if (token.kind === "hemisphere") addHemisphere(token.letter);
    else addNumber(token);
  }
  close();
  return groups;
}

/** Two unmarked numbers with no separator or hemisphere are two components. */
function splitPlainPair(groups: Component[]): Component[] {
  const [only] = groups;
  if (groups.length !== 1 || !only || only.hemisphere || only.numbers.length !== 2) return groups;
  if (only.numbers.some((number) => number.mark)) return groups;
  return only.numbers.map((number) => ({ numbers: [number] }));
}

/** Degrees, minutes and seconds that are well formed: a sign only on the degrees, a fraction only on the last part. */
function checkSexagesimalParts(degrees: NumberToken, minutes?: NumberToken, seconds?: NumberToken): void {
  if (minutes?.negative || seconds?.negative) throw new HonuaCoordinateTextError("Only the degrees may carry a sign.");
  const fractionBeforeLast =
    (minutes !== undefined && !Number.isInteger(degrees.value)) ||
    (seconds !== undefined && !Number.isInteger(minutes?.value ?? 0));
  if (fractionBeforeLast) {
    throw new HonuaCoordinateTextError("Only the last of degrees, minutes and seconds may have a fraction.");
  }
  if ((minutes?.value ?? 0) >= MINUTES_PER_DEGREE || (seconds?.value ?? 0) >= MINUTES_PER_DEGREE) {
    throw new HonuaCoordinateTextError("Minutes and seconds must be below 60.");
  }
}

function sexagesimal(component: Component): number {
  const [degrees, minutes, seconds, extra] = component.numbers;
  if (!degrees || extra) throw new HonuaCoordinateTextError("Each coordinate needs one to three numbers.");
  checkSexagesimalParts(degrees, minutes, seconds);
  const magnitude =
    degrees.value + (minutes?.value ?? 0) / MINUTES_PER_DEGREE + (seconds?.value ?? 0) / SECONDS_PER_DEGREE;
  const southOrWest = component.hemisphere === "S" || component.hemisphere === "W";
  if (degrees.negative && component.hemisphere) {
    throw new HonuaCoordinateTextError("A coordinate cannot carry both a minus sign and a hemisphere letter.");
  }
  return degrees.negative || southOrWest ? -magnitude : magnitude;
}

/** A projected coordinate is one plain number: degree, minute and second marks make no sense on it. */
function plainNumber(component: Component): number {
  const [only, extra] = component.numbers;
  if (!only || extra || only.mark) {
    throw new HonuaCoordinateTextError("Projected coordinates take one plain number per axis, without degree marks.");
  }
  return only.negative ? -only.value : only.value;
}

function geographicFromHemispheres(groups: readonly Component[]): HonuaCoordinatePosition {
  const latitude = groups.find((group) => group.hemisphere === "N" || group.hemisphere === "S");
  const longitude = groups.find((group) => group.hemisphere === "E" || group.hemisphere === "W");
  if (!latitude || !longitude) {
    throw new HonuaCoordinateTextError("Give one latitude (N or S) and one longitude (E or W).");
  }
  return { x: sexagesimal(longitude), y: sexagesimal(latitude) };
}

/** Read text written in `system`'s axis order. */
export function parseCoordinateText(text: string, system: HonuaCoordinateReferenceSystem): HonuaCoordinatePosition {
  const groups = splitPlainPair(components(tokenize(text)));
  if (groups.length !== 2) throw new HonuaCoordinateTextError("Enter exactly two coordinates.");
  const hemispheres = groups.filter((group) => group.hemisphere).length;
  if (hemispheres > 0 && system.kind !== "geographic") {
    throw new HonuaCoordinateTextError(`${system.label} coordinates take no hemisphere letters.`);
  }
  if (hemispheres === 2) return geographicFromHemispheres(groups);
  if (hemispheres === 1) throw new HonuaCoordinateTextError("Give a hemisphere letter on both coordinates or neither.");
  const read = system.kind === "geographic" ? sexagesimal : plainNumber;
  const [first, second] = groups.map(read) as [number, number];
  return firstAxisIsX(system) ? { x: first, y: second } : { x: second, y: first };
}

function firstAxisIsX(system: HonuaCoordinateReferenceSystem): boolean {
  return system.axisOrder === "lon-lat" || system.axisOrder === "east-north";
}

/** The two axis names in the order text for `system` is written. */
export function coordinateAxisNames(system: HonuaCoordinateReferenceSystem): readonly [string, string] {
  const [x, y] = system.kind === "geographic" ? ["Longitude", "Latitude"] : ["Easting", "Northing"];
  return firstAxisIsX(system) ? [x, y] : [y, x];
}

function dms(value: number, precision: number, hemispheres: "NS" | "EW"): string {
  const scale = 10 ** precision;
  const units = Math.round(Math.abs(value) * SECONDS_PER_DEGREE * scale);
  const degrees = Math.floor(units / (SECONDS_PER_DEGREE * scale));
  const minutes = Math.floor((units - degrees * SECONDS_PER_DEGREE * scale) / (MINUTES_PER_DEGREE * scale));
  const seconds = (units - degrees * SECONDS_PER_DEGREE * scale - minutes * MINUTES_PER_DEGREE * scale) / scale;
  const [positive, negative] = hemispheres === "NS" ? ["N", "S"] : ["E", "W"];
  const secondsText = seconds.toFixed(precision).padStart(precision > 0 ? precision + 3 : 2, "0");
  return `${degrees}°${String(minutes).padStart(2, "0")}'${secondsText}"${value < 0 && units > 0 ? negative : positive}`;
}

/** `value` to `precision` places; a value that rounds to zero carries no minus sign. */
function fixed(value: number, precision: number): string {
  const text = value.toFixed(precision);
  return Number(text) === 0 ? text.replace("-", "") : text;
}

/** Write `position` in `system`'s axis order with exactly `precision` decimals. */
export function formatCoordinateText(
  position: HonuaCoordinatePosition,
  system: HonuaCoordinateReferenceSystem,
  options: { readonly precision: number; readonly format: HonuaCoordinateTextFormat },
): string {
  const useDms = options.format === "dms" && system.kind === "geographic";
  const x = useDms ? dms(position.x, options.precision, "EW") : fixed(position.x, options.precision);
  const y = useDms ? dms(position.y, options.precision, "NS") : fixed(position.y, options.precision);
  return firstAxisIsX(system) ? `${x}, ${y}` : `${y}, ${x}`;
}
