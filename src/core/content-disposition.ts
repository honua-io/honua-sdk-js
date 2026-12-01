/**
 * Shared RFC 6266 / RFC 5987 `Content-Disposition` filename parser.
 *
 * Prefers `filename*=UTF-8''...` (percent-decoded safely) over legacy `filename="..."`.
 */
export function parseContentDispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(header)?.[1];
  if (star) {
    const cleaned = star.trim().replace(/^"|"$/g, "");
    try {
      return decodeURIComponent(cleaned) || undefined;
    } catch {
      return cleaned || undefined;
    }
  }
  return /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1]?.trim() || undefined;
}
