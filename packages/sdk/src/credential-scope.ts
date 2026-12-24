type HeaderMap = Readonly<Record<string, string>>;

/** Stands in for the page address outside a browser, so that relative addresses only match each other. */
const RELATIVE_ADDRESS_BASE = "http://relative.invalid/";

/**
 * Headers that describe the request and never identify the caller. A stream's position is one of them: a server that
 * does not receive it starts at the present, and the events in between are lost.
 */
const DESCRIPTIVE_HEADERS = new Set(["accept", "content-type", "last-event-id", "range", "x-grpc-web"]);

const pageAddress = () => globalThis.document?.baseURI ?? globalThis.location?.href ?? RELATIVE_ADDRESS_BASE;

function resolveAddress(address: string, base = pageAddress()): URL | undefined {
  try {
    return new URL(address, base);
  } catch {
    return undefined;
  }
}

/** The address as a request reaches it, written in one way only. */
export const absoluteAddress = (address: string): string | undefined => resolveAddress(address)?.href;

function originOf(address: string): string | undefined {
  const origin = resolveAddress(address)?.origin;
  return origin === "null" ? undefined : origin;
}

export function sameOrigin(left: string, right: string): boolean {
  const origin = originOf(left);
  return origin !== undefined && origin === originOf(right);
}

/** The document's own origin, which a `<base>` element does not change. */
export function withinPageOrigin(address: string): boolean {
  return originOf(address) === (globalThis.origin ?? new URL(RELATIVE_ADDRESS_BASE).origin);
}

/** Names of the headers that may identify the caller, in lower case. */
export function identifyingHeaders(headers: HeaderMap): string[] {
  return Object.keys(headers)
    .map((name) => name.toLowerCase())
    .filter((name) => !DESCRIPTIVE_HEADERS.has(name));
}

/** Keep every header for the origin it was set for; any other origin gets only descriptive headers. */
export function headersWithinOrigin(headers: HeaderMap | undefined, setFor: string, target: string): HeaderMap {
  if (sameOrigin(setFor, target)) return headers ?? {};
  return Object.fromEntries(
    Object.entries(headers ?? {}).filter(([name]) => DESCRIPTIVE_HEADERS.has(name.toLowerCase())),
  );
}

/** Whether an address leaves the machine without encryption. One that names no host belongs to the page. */
export function isUnencryptedRemote(address: string): boolean {
  const { protocol, hostname = "" } = resolveAddress(address) ?? {};
  const namesHost = resolveAddress(address, RELATIVE_ADDRESS_BASE)?.hostname !== "relative.invalid";
  return protocol === "http:" && namesHost && !/^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|\[::1\])$/.test(hostname);
}
