import { join } from "node:path";

export const FIXTURES = join(import.meta.dirname, "../fixtures/formats");

/** What `fixtures/formats/generate.py` wrote. Whole numbers above 2^53 are text, so that none is rounded. */
export const PLACES = [
  { id: 1, name: "Harbor", visitors: "9223372036854775807", open: true, position: [-157.87, 21.31] },
  { id: 2, name: "Unmapped", visitors: null, open: false, position: null },
  { id: 3, name: "Market", visitors: 7, open: null, position: [-157.86, 21.3] },
  { id: "9007199254740993", name: "Museum", visitors: "9007199254740995", open: true, position: [-155.09, 19.72] },
] as const;
export const MAPPED_PLACES = PLACES.filter(({ position }) => position);

/** Whole numbers in the form of `PLACES`, however the driver delivers them. */
export const comparable = (value: unknown): unknown => {
  if (typeof value !== "bigint") return value ?? null;
  return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
};
