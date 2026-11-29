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

const CONTROL_HANDLE =
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:document|[A-Za-z_$][\w$]*)\s*\.\s*(?:querySelector|getElementById|createElement)\s*(?:<[^>]*>)?\s*\(/g;
const HONUA_LISTENER = /([A-Za-z_$][\w$]*)\s*\.\s*addEventListener\s*\(\s*["'`](honua-[\w-]+)["'`]\s*,/g;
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

function controlHandles(source: string): ReadonlySet<string> {
  return new Set([...source.matchAll(CONTROL_HANDLE)].map((match) => match[1] as string));
}

/** The handler that starts at `from`: a braced body, or the expression of an arrow without braces. */
function handlerBody(source: string, from: number): { readonly body: string; readonly offset: number } {
  const arrow = /^\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*/.exec(source.slice(from));
  const start = from + (arrow?.[0].length ?? 0);
  if (arrow && source[start] !== "{") {
    const end = source.slice(start).search(/[;\n]/);
    return { body: source.slice(start, end < 0 ? undefined : start + end), offset: start };
  }
  return bracedBody(source, source.indexOf("{", start));
}

function bracedBody(source: string, open: number): { readonly body: string; readonly offset: number } {
  if (open < 0) return { body: "", offset: 0 };
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    if (depth === 0) return { body: source.slice(open + 1, index), offset: open + 1 };
  }
  return { body: "", offset: open + 1 };
}

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

function writesIn(body: string, handles: ReadonlySet<string>, sourceHandle: string) {
  const writes = /([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*(\(|=(?!=))/g;
  return [...body.matchAll(writes)].filter((match) => {
    const [, target = "", member = ""] = match;
    return target !== sourceHandle && handles.has(target) && !READ_ONLY_MEMBERS.has(member);
  });
}

/**
 * Report every `honua-*` event handler in `source` that writes to a different
 * control. An app wired only through an exploration context and an
 * interactions block reports none.
 */
export function findImperativeCrossControlUpdates(source: string): readonly HonuaCrossControlUpdate[] {
  const handles = controlHandles(source);
  const findings: HonuaCrossControlUpdate[] = [];
  for (const listener of source.matchAll(HONUA_LISTENER)) {
    const [statement, sourceHandle = "", event = ""] = listener;
    if (!handles.has(sourceHandle)) continue;
    const { body, offset } = handlerBody(source, (listener.index ?? 0) + statement.length);
    for (const write of writesIn(body, handles, sourceHandle)) {
      findings.push({
        line: lineAt(source, offset + (write.index ?? 0)),
        event,
        source: sourceHandle,
        target: write[1] as string,
        member: write[2] as string,
      });
    }
  }
  return findings;
}
