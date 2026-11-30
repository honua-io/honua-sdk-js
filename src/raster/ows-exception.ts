const OWS_EXCEPTION_RE = /<(?:[\w.-]+:)?Exception\b([^>]*)>/i;
const OWS_TEXT_RE = /<(?:[\w.-]+:)?ExceptionText\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?ExceptionText>/i;
const XML_ATTR_RE = /(\b[A-Za-z_][\w.-]*)\s*=\s*["']([^"']*)["']/g;
const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&",
};

/** Parsed OGC OWS ExceptionReport fields shared across WCS and raster budget errors. */
export interface ParsedOwsException {
  readonly code: string;
  readonly locator?: string;
  readonly message: string;
}

/** Decode standard XML character entities. */
export function decodeXmlEntities(value: string): string {
  return value.replace(/&(lt|gt|quot|apos|amp);/g, (match) => XML_ENTITIES[match] ?? match);
}

/** Parse XML attributes from an opening tag's attribute text (allowing whitespace around `=`). */
export function parseXmlAttributes(attributeText: string): Readonly<Record<string, string>> {
  const attrs: Record<string, string> = Object.create(null);
  for (const match of attributeText.matchAll(XML_ATTR_RE)) {
    const key = match[1]?.toLowerCase();
    if (key) attrs[key] = decodeXmlEntities(match[2] ?? "");
  }
  return attrs;
}

/** Extract OWS `Exception` code, optional `locator`, and `ExceptionText` from XML. */
export function parseOwsExceptionXml(xml: string): ParsedOwsException | undefined {
  const match = OWS_EXCEPTION_RE.exec(xml);
  if (!match) return undefined;
  const attrs = parseXmlAttributes(match[1] ?? "");
  const code = attrs.exceptioncode || "NoApplicableCode";
  const locator = attrs.locator?.trim() || undefined;
  const textMatch = OWS_TEXT_RE.exec(xml);
  const text = textMatch?.[1] ? decodeXmlEntities(stripXmlMarkup(textMatch[1]).trim()) : "";
  return { code, ...(locator ? { locator } : {}), message: text || `WCS request failed with ${code}.` };
}

function stripXmlMarkup(value: string): string {
  const text: string[] = [];
  let insideTag = false;
  for (const character of value) {
    if (character === "<") insideTag = true;
    else if (character === ">") insideTag = false;
    else if (!insideTag) text.push(character);
  }
  return text.join("");
}
