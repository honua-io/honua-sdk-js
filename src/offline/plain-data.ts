/**
 * The one plain-data check every offline input boundary uses: an ordinary or
 * null-prototype object with no symbol keys and only data properties, copied
 * so no accessor is ever invoked.
 */
export type PlainDataRead =
  | { readonly record: Record<string, unknown> }
  | {
      /** The offending own key, when one property is at fault. */
      readonly key?: string;
      readonly problem: string;
    };

export function readPlainDataRecord(value: unknown): PlainDataRead {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { problem: "must be a plain data object." };
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return { problem: "must use a safe prototype." };
  if (Object.getOwnPropertySymbols(value).length > 0) return { problem: "cannot contain symbol keys." };
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!("value" in descriptor)) return { key, problem: "must be a data property." };
    record[key] = descriptor.value;
  }
  return { record };
}

/** The dotted path and message for a failed read, rooted at `path`. */
export function plainDataFailure(
  read: Exclude<PlainDataRead, { readonly record: Record<string, unknown> }>,
  path: string,
): { readonly path: string; readonly message: string } {
  const at = read.key === undefined ? path : `${path}.${read.key}`;
  return { path: at, message: `${at} ${read.problem}` };
}
