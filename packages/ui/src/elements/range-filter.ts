import { type FilterExpr, filter } from "@honua/sdk";
import { formatLabel } from "../format.js";

type Ends = readonly [number, number];

export interface ChosenRange {
  readonly field: string;
  readonly chosen: Ends;
  /** Where the control starts and stops. */
  readonly limits: Ends;
  readonly encode?: (end: number) => number | string;
  readonly textOf: (end: number) => string;
}

/** Whether two places on a slider are the same. A browser gives the value of a slider with 15 digits only. */
export const isSamePlace = (a: number, b: number, [first, last]: Ends): boolean =>
  Math.abs(a - b) <= (last - first) * 1e-6;

/** Filter by the ends that the user moved. An end at its limit stays open, also for rows beyond what the control shows. */
export function rangeFilter({ field, chosen, limits, encode = (end) => end, textOf }: ChosenRange): {
  readonly expr: FilterExpr | null;
  readonly label: string;
} {
  const [low, high] = chosen;
  const [hasLow, hasHigh] = [!isSamePlace(low, limits[0], limits), !isSamePlace(high, limits[1], limits)];
  const ends = [
    ...(hasLow ? [filter.gte(field, encode(low))] : []),
    ...(hasHigh ? [filter.lte(field, encode(high))] : []),
  ];
  const text = hasLow ? (hasHigh ? `${textOf(low)}–${textOf(high)}` : `from ${textOf(low)}`) : `up to ${textOf(high)}`;
  return { expr: ends.length ? filter.and(...ends) : null, label: `${formatLabel(field)}: ${text}` };
}

const KEY_DIRECTIONS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

/** Move a slider without steps by a part of its range with an arrow key. Browsers do not agree on how far it moves. */
export function moveWithArrow(slider: HTMLInputElement, event: Event, leastMove = 0): void {
  const { key, altKey, ctrlKey, metaKey } = event as KeyboardEvent;
  const direction = KEY_DIRECTIONS[key];
  if (!direction || altKey || ctrlKey || metaKey || slider.step !== "any") return;
  event.preventDefault();
  const move = Math.max(leastMove, (Number(slider.max) - Number(slider.min)) / 100);
  slider.value = String(Number(slider.value) + direction * move);
  for (const type of ["input", "change"]) slider.dispatchEvent(new Event(type, { bubbles: true }));
}
