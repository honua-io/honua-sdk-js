/** Derive a default source identifier from a URL's final path segment, stripping query/fragment tokens. */
export function sourceIdFromUrl(url: string, extension: RegExp, fallback: string): string {
  const path = url.split(/[?#]/, 1)[0];
  return path.split("/").pop()?.replace(extension, "") || fallback;
}
