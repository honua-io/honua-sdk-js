/**
 * A static check apps run over their own source: it reports event handlers on
 * one Honua control that write to another control, the imperative wiring an
 * exploration context and an interactions block replace.
 *
 * It recognises a control held in a variable from `querySelector`,
 * `getElementById` or `createElement`, or in a variable assigned from one
 * (`const view = table;`), and an `addEventListener("honua-…")` handler on one
 * control that assigns a property of, or calls a method on, a different one —
 * directly, or through a helper function declared in the same file that the
 * handler calls, whether the helper names the control itself or receives it as
 * an argument.
 *
 * Known limits: it reads tokens, not scopes or types, so a variable shadowing
 * a control's name, other than a helper's own parameter, is treated as that
 * control; it follows one level of helper,
 * not helpers that call helpers, imported functions or methods; and it does
 * not see writes through destructuring, computed members (`table["filter"]`),
 * compound assignment (`+=`), a control written without a variable
 * (`document.querySelector("honua-map").zoomTo()`), a helper whose return
 * type annotation is an object literal type, or code inside a template
 * literal's `${…}`; a regular expression literal containing a quote or a
 * bracket can hide the code after it.
 *
 * @module
 */

/** One handler that updates another control. */
export interface HonuaCrossControlUpdate {
  /** The file scanned, when the caller named it. */
  readonly file?: string;
  /** 1-based line of the write, or of the helper call that performs it. */
  readonly line: number;
  /** The event whose handler performs the write. */
  readonly event: string;
  /** Variable holding the control the handler listens on. */
  readonly source: string;
  /** Variable holding the control the handler writes to, as the handler or helper names it. */
  readonly target: string;
  /** The updated control's lookup: its selector, `#id` or tag name, when written as a string literal. */
  readonly control?: string;
  /** Property assigned or method called on the target. */
  readonly member: string;
  /** The helper function the handler calls to make the write. */
  readonly via?: string;
}

/** Where the scanned source came from, for the findings it produces. */
export interface HonuaCrossControlScanOptions {
  readonly file?: string;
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
const ALIAS_TERMINATORS = new Set([";", ",", ")", "}"]);
const ARGUMENT_STARTS = new Set([",", "("]);
const ARGUMENT_ENDS = new Set([",", ")"]);
/** Where an arrow function's expression body ends: a terminator, or the next declaration. */
const EXPRESSION_ENDS = new Set([...ALIAS_TERMINATORS, ...DECLARATIONS, "function"]);
const OPENERS = new Set(["(", "{", "["]);
const CLOSERS = new Set([")", "}", "]"]);

interface Token {
  readonly text: string;
  readonly line: number;
  readonly kind: "identifier" | "string" | "punctuation";
}

const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const NEWLINE = 10;
const QUOTES = new Set(['"', "'", "`"]);

/** The offset just past the string literal that opens at `start`. */
function stringEnd(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote) index += source[index] === "\\" ? 2 : 1;
  return index + 1;
}

/** The offset just past a line or block comment that opens at `start`, or `start` when none does. */
function commentEnd(source: string, start: number): number {
  if (source[start] !== "/") return start;
  if (source[start + 1] === "/") {
    const newline = source.indexOf("\n", start);
    return newline < 0 ? source.length : newline;
  }
  if (source[start + 1] !== "*") return start;
  const close = source.indexOf("*/", start + 2);
  return close < 0 ? source.length : close + 2;
}

/** The token that starts at `index` (`undefined` for whitespace and comments) and the offset after it. */
function tokenAt(source: string, index: number, line: number): { readonly token?: Token; readonly end: number } {
  const afterComment = commentEnd(source, index);
  if (afterComment > index) return { end: afterComment };
  const character = source[index] as string;
  IDENTIFIER.lastIndex = index;
  const identifier = IDENTIFIER.exec(source)?.[0];
  if (identifier) return { token: { text: identifier, line, kind: "identifier" }, end: index + identifier.length };
  if (QUOTES.has(character)) {
    const end = stringEnd(source, index);
    return { token: { text: source.slice(index + 1, end - 1), line, kind: "string" }, end };
  }
  const token: Token | undefined = character.trim() ? { text: character, line, kind: "punctuation" } : undefined;
  return { ...(token ? { token } : {}), end: index + 1 };
}

function newlinesBetween(source: string, start: number, end: number): number {
  let count = 0;
  for (let index = start; index < end; index += 1) if (source.charCodeAt(index) === NEWLINE) count += 1;
  return count;
}

/** Identifiers, string literals and single punctuation characters, in order, each with its line. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  for (let index = 0; index < source.length; ) {
    const { token, end } = tokenAt(source, index, line);
    if (token) tokens.push(token);
    line += newlinesBetween(source, index, end);
    index = end;
  }
  return tokens;
}

function textAt(tokens: readonly Token[], index: number): string | undefined {
  return tokens[index]?.text;
}

/** For each opening bracket, the index of its closing partner (the token count when unclosed), in one pass. */
function matchBrackets(tokens: readonly Token[]): ReadonlyMap<number, number> {
  const closes = new Map<number, number>();
  const open: number[] = [];
  tokens.forEach((token, index) => {
    if (token.kind !== "punctuation") return;
    if (OPENERS.has(token.text)) open.push(index);
    else if (CLOSERS.has(token.text)) {
      const start = open.pop();
      if (start !== undefined) closes.set(start, index);
    }
  });
  for (const start of open) closes.set(start, tokens.length);
  return closes;
}

interface Scan {
  readonly tokens: readonly Token[];
  readonly closes: ReadonlyMap<number, number>;
  /** Each variable holding a control; aliases share their original's handle. */
  readonly controls: ReadonlyMap<string, ControlHandle>;
  readonly helpers: ReadonlyMap<string, Helper>;
}

type HelperScan = Pick<Scan, "tokens" | "closes" | "controls">;

interface ControlHandle {
  readonly id: number;
  /** The selector, `#id` or tag the control was looked up by; empty when it is not a literal. */
  readonly lookup: string;
}

interface Helper {
  readonly params: readonly string[];
  /** Every write in the helper's body, found once however often it is called. */
  readonly writes: readonly Write[];
}

function lookupLabel(method: string, argument: Token | undefined): string {
  if (argument?.kind !== "string") return "";
  return method === "getElementById" ? `#${argument.text}` : argument.text;
}

/** Controls looked up into a variable, and variables assigned from one, in source order. */
function controlHandles(tokens: readonly Token[]): ReadonlyMap<string, ControlHandle> {
  const handles = new Map<string, ControlHandle>();
  tokens.forEach((token, index) => {
    const name = textAt(tokens, index + 1);
    if (!DECLARATIONS.has(token.text) || !name || textAt(tokens, index + 2) !== "=") return;
    const assigned = handles.get(textAt(tokens, index + 3) ?? "");
    const terminator = tokens[index + 4];
    const nextLineStatement =
      terminator?.kind !== "punctuation" && (terminator?.line ?? 0) > (tokens[index + 3]?.line ?? 0);
    const statementEnds = !terminator || ALIAS_TERMINATORS.has(terminator.text) || nextLineStatement;
    if (assigned && statementEnds) handles.set(name, assigned);
    const method = textAt(tokens, index + 5);
    if (textAt(tokens, index + 4) === "." && method && LOOKUPS.has(method))
      handles.set(name, { id: index, lookup: lookupLabel(method, tokens[index + 7]) });
  });
  return handles;
}

/** Parameter names between the `(` at `open` and its partner. */
function parameterNames(tokens: readonly Token[], open: number, close: number): string[] {
  const names: string[] = [];
  for (let index = open + 1; index < close; index += 1) {
    const previous = textAt(tokens, index - 1);
    if (tokens[index]?.kind === "identifier" && (previous === "(" || previous === ","))
      names.push(tokens[index]?.text as string);
  }
  return names;
}

/** The end of an arrow body that starts at `start`: its closing brace, or the end of the expression. */
function bodyEnd(scan: Pick<Scan, "tokens" | "closes">, start: number): number {
  const close = scan.closes.get(start);
  if (textAt(scan.tokens, start) === "{" && close !== undefined) return close;
  let index = start;
  while (index < scan.tokens.length && !EXPRESSION_ENDS.has(textAt(scan.tokens, index) as string)) {
    index = (scan.closes.get(index) ?? index) + 1;
  }
  return index;
}

/** Where the parameter list of a helper declared at `index` opens: `function name(`, `const name = (` or `const name = function (`. */
function helperParametersAt(tokens: readonly Token[], index: number): number | undefined {
  if (textAt(tokens, index) === "function") return index + 2;
  if (!DECLARATIONS.has(textAt(tokens, index) ?? "") || textAt(tokens, index + 2) !== "=") return undefined;
  const initializer = initializerStart(tokens, index);
  if (textAt(tokens, initializer) !== "function") return initializer;
  return textAt(tokens, initializer + 1) === "(" ? initializer + 1 : initializer + 2;
}

/** The first token of the value a declaration at `index` assigns, past an `async` modifier. */
function initializerStart(tokens: readonly Token[], index: number): number {
  return textAt(tokens, index + 3) === "async" ? index + 4 : index + 3;
}

function arrowAt(tokens: readonly Token[], index: number): boolean {
  return textAt(tokens, index) === "=" && textAt(tokens, index + 1) === ">";
}

/** The first token of the body after a parameter list closing at `close`, past any return type annotation. */
function bodyStart(
  scan: Pick<Scan, "tokens" | "closes">,
  close: number,
): { readonly start: number; readonly arrow: boolean } {
  let index = close + 1;
  if (textAt(scan.tokens, index) === ":") {
    while (
      index < scan.tokens.length &&
      !["{", ";"].includes(textAt(scan.tokens, index) ?? "") &&
      !arrowAt(scan.tokens, index)
    )
      index = textAt(scan.tokens, index) === "(" ? (scan.closes.get(index) ?? index) + 1 : index + 1;
  }
  return arrowAt(scan.tokens, index) ? { start: index + 2, arrow: true } : { start: index, arrow: false };
}

/** A helper's parameters and the writes in its body that can reach a control: to a parameter or a control variable. */
function helperWithBody(scan: HelperScan, params: readonly string[], start: number): Helper {
  const writes = writesBetween(scan.tokens, start, bodyEnd(scan, start)).filter(
    (write) => params.includes(write.target) || scan.controls.has(write.target),
  );
  return { params, writes };
}

/** A helper declared at `index` as a function declaration, function expression or arrow function, if there is one. */
function helperAt(scan: HelperScan, index: number): [string, Helper] | undefined {
  const { tokens, closes } = scan;
  const name = tokens[index + 1];
  if (name?.kind !== "identifier") return;
  const initializer = initializerStart(tokens, index);
  const single = tokens[initializer];
  if (
    DECLARATIONS.has(textAt(tokens, index) ?? "") &&
    single?.kind === "identifier" &&
    arrowAt(tokens, initializer + 1)
  )
    return [name.text, helperWithBody(scan, [single.text], initializer + 3)];
  const open = helperParametersAt(tokens, index);
  const close = open === undefined ? undefined : closes.get(open);
  if (open === undefined || close === undefined || textAt(tokens, open) !== "(") return;
  const { start, arrow } = bodyStart(scan, close);
  const isFunction = textAt(tokens, index) === "function" || textAt(tokens, initializer) === "function";
  if ((!arrow && !isFunction) || (!arrow && textAt(tokens, start) !== "{")) return;
  return [name.text, helperWithBody(scan, parameterNames(tokens, open, close), start)];
}

function helperFunctions(scan: HelperScan): ReadonlyMap<string, Helper> {
  const helpers = new Map<string, Helper>();
  scan.tokens.forEach((_token, index) => {
    const helper = helperAt(scan, index);
    if (helper) helpers.set(...helper);
  });
  return helpers;
}

interface Write {
  readonly target: string;
  readonly member: string;
  readonly index: number;
}

/** A write `target.member…(` or `target.member… =` starting at `index`, if there is one. */
function writeAt(tokens: readonly Token[], index: number): Write | undefined {
  if (
    tokens[index]?.kind !== "identifier" ||
    textAt(tokens, index - 1) === "." ||
    textAt(tokens, index + 1) !== "." ||
    tokens[index + 2]?.kind !== "identifier"
  )
    return undefined;
  let next = index + 3;
  while (textAt(tokens, next) === "." && tokens[next + 1]?.kind === "identifier") next += 2;
  const after = textAt(tokens, next);
  const assigns = after === "=" && textAt(tokens, next + 1) !== "=" && textAt(tokens, next + 1) !== ">";
  if (after !== "(" && !assigns) return undefined;
  const member = textAt(tokens, index + 2) as string;
  return READ_ONLY_MEMBERS.has(member) ? undefined : { target: textAt(tokens, index) as string, member, index };
}

function writesBetween(tokens: readonly Token[], start: number, end: number): Write[] {
  const writes: Write[] = [];
  for (let index = start; index < end; index += 1) {
    const write = writeAt(tokens, index);
    if (write) writes.push(write);
  }
  return writes;
}

/** The control each argument of the call whose `(` is at `open` names, by the helper's parameter names. */
function argumentControls(scan: Scan, open: number, params: readonly string[]): Map<string, string> {
  const bound = new Map<string, string>();
  const close = scan.closes.get(open) ?? open;
  let position = 0;
  for (let index = open + 1; index < close; index = (scan.closes.get(index) ?? index) + 1) {
    const token = scan.tokens[index];
    const text = token?.text as string;
    const wholeArgument =
      ARGUMENT_STARTS.has(textAt(scan.tokens, index - 1) ?? "") &&
      ARGUMENT_ENDS.has(textAt(scan.tokens, index + 1) ?? "");
    const param = params[position];
    if (text === ",") position += 1;
    else if (param && token?.kind === "identifier" && wholeArgument && scan.controls.has(text)) bound.set(param, text);
  }
  return bound;
}

interface HandlerWrite extends Write {
  /** The control variable the write resolves to. */
  readonly control: string;
  readonly line: number;
  readonly via?: string;
}

/** A handler's use of a helper: its name, the controls bound to its parameters, and the line of the use. */
interface HelperUse {
  readonly name: string;
  readonly bound: ReadonlyMap<string, string>;
  readonly line: number;
}

/** The writes a helper makes, resolved to controls through the arguments bound to its parameters. */
function helperBodyWrites(scan: Scan, { name, bound, line }: HelperUse): HandlerWrite[] {
  const helper = scan.helpers.get(name);
  if (!helper) return [];
  return helper.writes.flatMap((write) => {
    const control = bound.get(write.target) ?? (helper.params.includes(write.target) ? undefined : write.target);
    return control && scan.controls.has(control) ? [{ ...write, control, line, via: name }] : [];
  });
}

/** The writes made by a helper called at `index` (`name(…)`), if a helper is called there. */
function helperCallWrites(scan: Scan, index: number): HandlerWrite[] {
  const name = textAt(scan.tokens, index) as string;
  const helper = scan.helpers.get(name);
  if (!helper || textAt(scan.tokens, index - 1) === "." || textAt(scan.tokens, index + 1) !== "(") return [];
  const bound = argumentControls(scan, index + 1, helper.params);
  return helperBodyWrites(scan, { name, bound, line: scan.tokens[index]?.line ?? 0 });
}

/** The writes of the handler passed to `addEventListener`, whose arguments run from `start` to `end`. */
function handlerWrites(scan: Scan, start: number, end: number): HandlerWrite[] {
  const handler = scan.tokens[start + 1];
  const handlerOnly = end === start + 2 || textAt(scan.tokens, start + 2) === ",";
  if (handlerOnly && handler && scan.helpers.has(handler.text))
    return helperBodyWrites(scan, { name: handler.text, bound: new Map(), line: handler.line });
  const direct = writesBetween(scan.tokens, start, end)
    .filter((write) => scan.controls.has(write.target))
    .map((write) => ({ ...write, control: write.target, line: scan.tokens[write.index]?.line ?? 0 }));
  const viaHelpers: HandlerWrite[] = [];
  for (let index = start; index < end; index += 1) viaHelpers.push(...helperCallWrites(scan, index));
  return [...direct, ...viaHelpers].sort((left, right) => left.line - right.line);
}

function prepare(source: string): Scan {
  const tokens = tokenize(source);
  const closes = matchBrackets(tokens);
  const controls = controlHandles(tokens);
  return { tokens, closes, controls, helpers: helperFunctions({ tokens, closes, controls }) };
}

/**
 * Report every `honua-*` event handler in `source` that writes to a different
 * control. An app wired only through an exploration context and an
 * interactions block reports none.
 */
export function findImperativeCrossControlUpdates(
  source: string,
  options: HonuaCrossControlScanOptions = {},
): readonly HonuaCrossControlUpdate[] {
  const scan = prepare(source);
  const findings: HonuaCrossControlUpdate[] = [];
  scan.tokens.forEach((token, index) => {
    const event = scan.tokens[index + 4];
    const listened = scan.controls.get(token.text);
    const isListener = textAt(scan.tokens, index + 2) === "addEventListener" && textAt(scan.tokens, index + 3) === "(";
    if (!isListener || !listened || event?.kind !== "string" || !event.text.startsWith("honua-")) return;
    const end = scan.closes.get(index + 3) ?? scan.tokens.length;
    for (const write of handlerWrites(scan, index + 5, end)) {
      const written = scan.controls.get(write.control);
      if (!written || written.id === listened.id) continue;
      findings.push({
        ...(options.file ? { file: options.file } : {}),
        line: write.line,
        event: event.text,
        source: token.text,
        target: write.target,
        ...(written.lookup ? { control: written.lookup } : {}),
        member: write.member,
        ...(write.via ? { via: write.via } : {}),
      });
    }
  });
  return findings;
}
