/**
 * A static check apps run over their own source: it reports event handlers on
 * one Honua control that write to another control, the imperative wiring an
 * exploration context and an interactions block replace.
 *
 * It recognises the common shape — a control held in a variable from
 * `querySelector`, `getElementById` or `createElement`, and an
 * `addEventListener("honua-…")` handler on one of them that assigns a property
 * of, or calls a method on, a different one — by scanning the text. It does
 * not run or type-check the code, so a write through an alias or a helper
 * function goes unreported.
 *
 * @module
 */

/** One handler that updates another control. */
export interface HonuaCrossControlUpdate {
  /** 1-based line of the write. */
  readonly line: number;
  /** The event whose handler performs the write. */
  readonly event: string;
  /** Variable holding the control the handler listens on. */
  readonly source: string;
  /** Variable holding the control the handler writes to. */
  readonly target: string;
  /** Property assigned or method called on the target. */
  readonly member: string;
}

const LOOKUPS = new Set(["querySelector", "getElementById", "createElement"]);
const DECLARATIONS = new Set(["const", "let", "var"]);
const READ_ONLY_MEMBERS = new Set([
  "getAttribute",
  "hasAttribute",
  "querySelector",
  "querySelectorAll",
  "contains",
  "closest",
  "matches",
  "getBoundingClientRect",
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
]);

interface Token {
  readonly text: string;
  readonly offset: number;
  readonly kind: "identifier" | "string" | "punctuation";
}

const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const QUOTES = new Set(['"', "'", "`"]);

/** The offset just past the string literal that opens at `start`. */
function stringEnd(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote) index += source[index] === "\\" ? 2 : 1;
  return index + 1;
}

/** The token that starts at `index` (`undefined` for whitespace) and the offset after it. */
function tokenAt(source: string, index: number): { readonly token?: Token; readonly end: number } {
  const character = source[index] as string;
  IDENTIFIER.lastIndex = index;
  const identifier = IDENTIFIER.exec(source)?.[0];
  if (identifier)
    return { token: { text: identifier, offset: index, kind: "identifier" }, end: index + identifier.length };
  if (QUOTES.has(character)) {
    const end = stringEnd(source, index);
    return { token: { text: source.slice(index + 1, end - 1), offset: index, kind: "string" }, end };
  }
  const token: Token | undefined = character.trim()
    ? { text: character, offset: index, kind: "punctuation" }
    : undefined;
  return { ...(token ? { token } : {}), end: index + 1 };
}

/** Identifiers, string literals and single punctuation characters, in order; whitespace is dropped. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  for (let index = 0; index < source.length; ) {
    const { token, end } = tokenAt(source, index);
    if (token) tokens.push(token);
    index = end;
  }
  return tokens;
}

function textAt(tokens: readonly Token[], index: number): string | undefined {
  return tokens[index]?.text;
}

/** Variables assigned a control from `querySelector`, `getElementById` or `createElement`. */
function controlHandles(tokens: readonly Token[]): ReadonlySet<string> {
  const handles = new Set<string>();
  tokens.forEach((token, index) => {
    const lookup = textAt(tokens, index + 5);
    if (!DECLARATIONS.has(token.text) || textAt(tokens, index + 2) !== "=" || textAt(tokens, index + 4) !== ".") return;
    if (lookup && LOOKUPS.has(lookup)) handles.add(textAt(tokens, index + 1) as string);
  });
  return handles;
}

/** The index of the `)` that closes the `(` at `open`. */
function closingParen(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let index = open; index < tokens.length; index += 1) {
    if (tokens[index]?.text === "(") depth += 1;
    else if (tokens[index]?.text === ")") depth -= 1;
    if (depth === 0) return index;
  }
  return tokens.length;
}

/** A write `target.member…(` or `target.member… =` starting at `index`, if there is one. */
function writeAt(tokens: readonly Token[], index: number): { target: string; member: string } | undefined {
  if (
    tokens[index]?.kind !== "identifier" ||
    textAt(tokens, index + 1) !== "." ||
    tokens[index + 2]?.kind !== "identifier"
  )
    return undefined;
  let next = index + 3;
  while (textAt(tokens, next) === "." && tokens[next + 1]?.kind === "identifier") next += 2;
  const after = textAt(tokens, next);
  const assigns = after === "=" && textAt(tokens, next + 1) !== "=" && textAt(tokens, next + 1) !== ">";
  if (after !== "(" && !assigns) return undefined;
  return { target: textAt(tokens, index) as string, member: textAt(tokens, index + 2) as string };
}

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

/**
 * Report every `honua-*` event handler in `source` that writes to a different
 * control. An app wired only through an exploration context and an
 * interactions block reports none.
 */
export function findImperativeCrossControlUpdates(source: string): readonly HonuaCrossControlUpdate[] {
  const tokens = tokenize(source);
  const handles = controlHandles(tokens);
  const findings: HonuaCrossControlUpdate[] = [];
  tokens.forEach((token, index) => {
    const event = tokens[index + 4];
    const isListener = textAt(tokens, index + 2) === "addEventListener" && textAt(tokens, index + 3) === "(";
    if (!isListener || !handles.has(token.text) || event?.kind !== "string" || !event.text.startsWith("honua-")) return;
    const end = closingParen(tokens, index + 3);
    for (let cursor = index + 5; cursor < end; cursor += 1) {
      const write = writeAt(tokens, cursor);
      if (!write || write.target === token.text || !handles.has(write.target) || READ_ONLY_MEMBERS.has(write.member))
        continue;
      const offset = tokens[cursor]?.offset ?? 0;
      findings.push({ line: lineAt(source, offset), event: event.text, source: token.text, ...write });
    }
  });
  return findings;
}
