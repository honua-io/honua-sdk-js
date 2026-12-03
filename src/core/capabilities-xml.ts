/**
 * Bounded XML tree used by the WMS/WMTS capabilities readers.
 *
 * This is deliberately not a general XML implementation. It accepts the XML
 * 1.0 subset used by OGC service metadata, matches namespace-qualified names
 * by their local suffix, and rejects declarations that could introduce
 * external entities. Every allocation is covered by a small fixed budget so a
 * capabilities response cannot turn metadata discovery into an unbounded
 * parser workload.
 *
 * @internal
 */

import { type HonuaErrorOptions, HonuaSdkError } from "./error-envelope.js";
import { decodeXmlText } from "./xml-text.js";

/** Thrown when an OGC WMS/WMTS XML capabilities document is malformed or exceeds parser bounds. */
export class HonuaCapabilitiesXmlError extends HonuaSdkError {
  public constructor(message: string, options: HonuaErrorOptions = {}) {
    super("core.capabilities-xml.parse", message, options);
    this.name = "HonuaCapabilitiesXmlError";
  }
}

export const OGC_CAPABILITIES_XML_LIMITS = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxElements: 12_000,
  maxDepth: 32,
  maxAttributesPerElement: 64,
  maxAttributeBytes: 64 * 1024,
  maxTextBytes: 512 * 1024,
});

export interface CapabilitiesXmlElement {
  readonly name: string;
  readonly localName: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly CapabilitiesXmlElement[];
  readonly text: string;
}

interface MutableCapabilitiesXmlElement {
  name: string;
  localName: string;
  attributes: Record<string, string>;
  children: MutableCapabilitiesXmlElement[];
  textChunks: string[];
  textBytes: number;
}

export function parseCapabilitiesXml(xml: string, family: "WMS" | "WMTS"): CapabilitiesXmlElement {
  if (typeof xml !== "string" || xml.length === 0)
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities body is empty`);
  if (utf8Length(xml) > OGC_CAPABILITIES_XML_LIMITS.maxBytes) {
    throw new HonuaCapabilitiesXmlError(
      `${family} Capabilities exceeds the ${OGC_CAPABILITIES_XML_LIMITS.maxBytes}-byte XML limit`,
    );
  }
  const declarationProbe = xml.toLowerCase();
  if (declarationProbe.includes("<!doctype") || declarationProbe.includes("<!entity")) {
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities rejects DOCTYPE and ENTITY declarations`);
  }

  let cursor = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  let root: MutableCapabilitiesXmlElement | undefined;
  const stack: MutableCapabilitiesXmlElement[] = [];
  let elements = 0;

  while (cursor < xml.length) {
    const angle = xml.indexOf("<", cursor);
    if (angle < 0) {
      appendText(stack.at(-1), xml.slice(cursor), family);
      cursor = xml.length;
      break;
    }
    appendText(stack.at(-1), xml.slice(cursor, angle), family);
    const specialNext = consumeSpecialMarkup(xml, angle, { stack, family });
    if (specialNext !== undefined) {
      cursor = specialNext;
      continue;
    }

    const close = findTagEnd(xml, angle);
    if (close < 0) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unterminated tag`);
    const closing = xml.charCodeAt(angle + 1) === 47;
    const rawTag = xml.slice(angle + (closing ? 2 : 1), close);
    if (rawTag.length === 0 || isWhitespace(rawTag.charCodeAt(0))) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an invalid tag`);
    }
    const raw = trimXmlWhitespaceEnd(rawTag);
    if (closing) {
      popExpectedClosingTag(stack, raw, family);
      cursor = close + 1;
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const body = selfClosing ? trimXmlWhitespaceEnd(raw.slice(0, -1)) : raw;
    const { name, attributes } = parseOpeningTag(body, family);
    elements += 1;
    if (elements > OGC_CAPABILITIES_XML_LIMITS.maxElements) {
      throw new HonuaCapabilitiesXmlError(
        `${family} Capabilities exceeds the ${OGC_CAPABILITIES_XML_LIMITS.maxElements}-element limit`,
      );
    }
    if (stack.length + 1 > OGC_CAPABILITIES_XML_LIMITS.maxDepth) {
      throw new HonuaCapabilitiesXmlError(
        `${family} Capabilities exceeds the ${OGC_CAPABILITIES_XML_LIMITS.maxDepth}-level XML limit`,
      );
    }
    const node: MutableCapabilitiesXmlElement = {
      name,
      localName: localName(name),
      attributes,
      children: [],
      textChunks: [],
      textBytes: 0,
    };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else if (root) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains multiple root elements`);
    else root = node;
    if (!selfClosing) stack.push(node);
    cursor = close + 1;
  }

  if (stack.length > 0) {
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unclosed <${stack.at(-1)!.name}> element`);
  }
  if (!root) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains no root element`);
  return freezeElement(root);
}

export function xmlChild(
  node: CapabilitiesXmlElement | undefined,
  localName: string,
): CapabilitiesXmlElement | undefined {
  return node?.children.find((child) => child.localName === localName);
}

export function xmlChildren(
  node: CapabilitiesXmlElement | undefined,
  localName: string,
): readonly CapabilitiesXmlElement[] {
  return node?.children.filter((child) => child.localName === localName) ?? [];
}

export function xmlAttribute(node: CapabilitiesXmlElement, name: string): string | undefined {
  return node.attributes[name] ?? node.attributes[localName(name)];
}

export function xmlText(node: CapabilitiesXmlElement | undefined): string | undefined {
  if (!node) return undefined;
  const value = node.text.trim();
  return value.length > 0 ? value : undefined;
}

function appendText(node: MutableCapabilitiesXmlElement | undefined, value: string, family: string): void {
  if (value.length === 0) return;
  if (!node) {
    if (!isXmlWhitespaceText(value)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains text outside its root element`);
    }
    return;
  }
  appendDecodedText(node, decodeCapabilitiesText(value, family), family);
}

function appendDecodedText(node: MutableCapabilitiesXmlElement, value: string, family: string): void {
  if (value.length === 0) return;
  assertXmlCharacters(value, family);
  const valueBytes = utf8Length(value);
  if (valueBytes > OGC_CAPABILITIES_XML_LIMITS.maxTextBytes - node.textBytes) {
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities element text exceeds the bounded text limit`);
  }
  node.textBytes += valueBytes;
  node.textChunks.push(value);
}

function parseOpeningTag(body: string, family: string): { name: string; attributes: Record<string, string> } {
  let cursor = 0;
  while (cursor < body.length && !isWhitespace(body.charCodeAt(cursor))) cursor += 1;
  const name = body.slice(0, cursor);
  if (!validXmlName(name))
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an invalid element name`);
  const attributes: Record<string, string> = Object.create(null) as Record<string, string>;
  const attributeLocals = new Set<string>();
  let count = 0;
  while (cursor < body.length) {
    while (cursor < body.length && isWhitespace(body.charCodeAt(cursor))) cursor += 1;
    if (cursor >= body.length) break;
    const nameStart = cursor;
    while (cursor < body.length && !isWhitespace(body.charCodeAt(cursor)) && body[cursor] !== "=") cursor += 1;
    const attributeName = body.slice(nameStart, cursor);
    if (!validXmlName(attributeName))
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an invalid attribute name`);
    count += 1;
    if (count > OGC_CAPABILITIES_XML_LIMITS.maxAttributesPerElement) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities element exceeds the bounded attribute count`);
    }
    while (cursor < body.length && isWhitespace(body.charCodeAt(cursor))) cursor += 1;
    if (body[cursor] !== "=")
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities attribute "${attributeName}" lacks '='`);
    cursor += 1;
    while (cursor < body.length && isWhitespace(body.charCodeAt(cursor))) cursor += 1;
    const quote = body[cursor];
    if (quote !== '"' && quote !== "'") {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities attribute "${attributeName}" must be quoted`);
    }
    const end = body.indexOf(quote, cursor + 1);
    if (end < 0)
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities attribute "${attributeName}" is unterminated`);
    const rawValue = body.slice(cursor + 1, end);
    if (rawValue.includes("<")) {
      throw new HonuaCapabilitiesXmlError(
        `${family} Capabilities attribute "${attributeName}" contains an unescaped '<'`,
      );
    }
    const value = decodeCapabilitiesText(rawValue, family);
    if (utf8Length(value) > OGC_CAPABILITIES_XML_LIMITS.maxAttributeBytes) {
      throw new HonuaCapabilitiesXmlError(
        `${family} Capabilities attribute "${attributeName}" exceeds the bounded value limit`,
      );
    }
    if (Object.hasOwn(attributes, attributeName)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities repeats attribute "${attributeName}"`);
    }
    const local = localName(attributeName);
    const namespaceDeclaration = attributeName === "xmlns" || attributeName.startsWith("xmlns:");
    if (!namespaceDeclaration && attributeLocals.has(local)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities repeats namespace-local attribute "${local}"`);
    }
    attributes[attributeName] = value;
    if (!namespaceDeclaration) {
      attributeLocals.add(local);
      if (attributeName !== local) attributes[local] = value;
    }
    cursor = end + 1;
    if (cursor < body.length && !isWhitespace(body.charCodeAt(cursor))) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities attributes must be separated by XML whitespace`);
    }
  }
  return { name, attributes };
}

function decodeCapabilitiesText(value: string, family: string): string {
  let cursor = 0;
  while (cursor < value.length) {
    const ampersand = value.indexOf("&", cursor);
    if (ampersand < 0) break;
    const semicolon = value.indexOf(";", ampersand + 1);
    const nestedAmpersand = value.indexOf("&", ampersand + 1);
    if (semicolon < 0 || (nestedAmpersand >= 0 && nestedAmpersand < semicolon)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unterminated XML entity reference`);
    }
    const entity = value.slice(ampersand + 1, semicolon);
    if (!validEntityReference(entity)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains unsupported XML entity "&${entity};"`);
    }
    cursor = semicolon + 1;
  }
  const decoded = decodeXmlText(value);
  assertXmlCharacters(decoded, family);
  return decoded;
}

function validEntityReference(entity: string): boolean {
  if (entity === "lt" || entity === "gt" || entity === "amp" || entity === "apos" || entity === "quot") {
    return true;
  }
  const numeric =
    entity.startsWith("#x") || entity.startsWith("#X")
      ? /^[0-9A-Fa-f]+$/.test(entity.slice(2))
        ? Number.parseInt(entity.slice(2), 16)
        : Number.NaN
      : entity.startsWith("#") && /^\d+$/.test(entity.slice(1))
        ? Number.parseInt(entity.slice(1), 10)
        : Number.NaN;
  return Number.isSafeInteger(numeric) && validXmlCodePoint(numeric);
}

function assertXmlCharacters(value: string, family: string): void {
  for (const character of value) {
    if (!validXmlCodePoint(character.codePointAt(0)!)) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains a character forbidden by XML 1.0`);
    }
  }
}

function validXmlCodePoint(value: number): boolean {
  return (
    value === 0x09 ||
    value === 0x0a ||
    value === 0x0d ||
    (value >= 0x20 && value <= 0xd7ff) ||
    (value >= 0xe000 && value <= 0xfffd) ||
    (value >= 0x10000 && value <= 0x10ffff)
  );
}

function findTagEnd(xml: string, start: number): number {
  let quote: '"' | "'" | undefined;
  for (let cursor = start + 1; cursor < xml.length; cursor += 1) {
    const value = xml[cursor];
    if (quote) {
      if (value === quote) quote = undefined;
    } else if (value === '"' || value === "'") quote = value;
    else if (value === ">") return cursor;
  }
  return -1;
}

function validXmlName(value: string): boolean {
  const parts = value.split(":");
  return parts.length <= 2 && parts.every((part) => /^[A-Za-z_][A-Za-z0-9_.-]*$/u.test(part));
}

function localName(value: string): string {
  const separator = value.indexOf(":");
  return separator < 0 ? value : value.slice(separator + 1);
}

function popExpectedClosingTag(stack: MutableCapabilitiesXmlElement[], raw: string, family: string): void {
  const expected = stack.at(-1);
  if (!expected || raw !== expected.name) {
    throw new HonuaCapabilitiesXmlError(
      `${family} Capabilities has mismatched closing tag </${raw}>${expected ? `; expected </${expected.name}>` : ""}`,
    );
  }
  stack.pop();
}

function consumeSpecialMarkup(
  xml: string,
  angle: number,
  state: { readonly stack: MutableCapabilitiesXmlElement[]; readonly family: string },
): number | undefined {
  const { stack, family } = state;
  if (xml.startsWith("<!--", angle)) {
    const end = xml.indexOf("-->", angle + 4);
    if (end < 0) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unterminated comment`);
    return end + 3;
  }
  if (xml.startsWith("<![CDATA[", angle)) {
    const end = xml.indexOf("]]>", angle + 9);
    if (end < 0) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains unterminated CDATA`);
    const node = stack.at(-1);
    if (!node) throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains CDATA outside its root element`);
    appendDecodedText(node, xml.slice(angle + 9, end), family);
    return end + 3;
  }
  if (xml.startsWith("<?", angle)) {
    const end = xml.indexOf("?>", angle + 2);
    if (end < 0) {
      throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unterminated processing instruction`);
    }
    return end + 2;
  }
  if (xml.startsWith("<!", angle)) {
    throw new HonuaCapabilitiesXmlError(`${family} Capabilities contains an unsupported XML declaration`);
  }
  return undefined;
}

function isWhitespace(value: number): boolean {
  return value === 32 || value === 9 || value === 10 || value === 13;
}

function isXmlWhitespaceText(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!isWhitespace(value.charCodeAt(index))) return false;
  }
  return true;
}

function trimXmlWhitespaceEnd(value: string): string {
  let end = value.length;
  while (end > 0 && isWhitespace(value.charCodeAt(end - 1))) end -= 1;
  return value.slice(0, end);
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function freezeElement(node: MutableCapabilitiesXmlElement): CapabilitiesXmlElement {
  const children = Object.freeze(node.children.map(freezeElement));
  return Object.freeze({
    name: node.name,
    localName: node.localName,
    attributes: Object.freeze({ ...node.attributes }),
    children,
    text: node.textChunks.join(""),
  });
}
