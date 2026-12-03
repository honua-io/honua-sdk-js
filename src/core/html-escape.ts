/**
 * Shared HTML text and attribute escaping utilities.
 *
 * @module
 */

/** Escape special HTML characters (`&`, `<`, `>`, `"`, `'`) for safe interpolation in text or attribute contexts. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Escape a value for safe interpolation inside a quoted HTML attribute. */
export function escapeAttribute(value: string): string {
  return escapeHtml(value);
}
