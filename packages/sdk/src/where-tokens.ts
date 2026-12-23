import { HonuaValidationError } from "./errors.js";

export type WhereToken =
  | { readonly kind: "op"; readonly value: string }
  | { readonly kind: "punct"; readonly value: string }
  | { readonly kind: "kw"; readonly value: string }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "literal"; readonly value: string | number | boolean | null };

const KEYWORDS = new Set(["AND", "OR", "NOT", "IS", "IN", "BETWEEN", "LIKE", "ILIKE"]);
const NAMED_VALUES: ReadonlyMap<string, boolean | null> = new Map([
  ["TRUE", true],
  ["FALSE", false],
  ["NULL", null],
]);

const LEXEME = new RegExp(
  [
    String.raw`(?<space>[\0- ]+)`,
    String.raw`(?<punct>[(),])`,
    String.raw`(?<op><=|>=|<>|!=|[=<>])`,
    String.raw`'(?<text>(?:[^']|'')*)'`,
    String.raw`"(?<name>(?:[^"]|"")+)"`,
    String.raw`(?<number>-?\d+(?:\.\d*)?)`,
    String.raw`(?<word>[A-Za-z_][\w.-]*)`,
  ].join("|"),
  "y",
);
const EXCERPT_LENGTH = 12;

function numberToken(digits: string, clause: string): WhereToken {
  const value = Number(digits);
  if (!Number.isFinite(value)) throw new HonuaValidationError(`Invalid numeric literal in where clause: ${clause}`);
  const isLongWholeNumber = !Number.isSafeInteger(value) && !digits.includes(".");
  return { kind: "literal", value: isLongWholeNumber ? String(BigInt(digits)) : value };
}

function wordToken(word: string): WhereToken {
  const upper = word.toUpperCase();
  const named = NAMED_VALUES.get(upper);
  if (named !== undefined) return { kind: "literal", value: named };
  return KEYWORDS.has(upper) ? { kind: "kw", value: upper } : { kind: "ident", value: word };
}

function tokenOf(lexeme: Record<string, string | undefined>, clause: string): WhereToken {
  const { punct, op, text, name, number, word = "" } = lexeme;
  if (punct) return { kind: "punct", value: punct };
  if (op) return { kind: "op", value: op };
  if (text !== undefined) return { kind: "literal", value: text.replaceAll("''", "'") };
  if (name) return { kind: "ident", value: name.replaceAll('""', '"') };
  return number ? numberToken(number, clause) : wordToken(word);
}

function unreadable(rest: string, clause: string): HonuaValidationError {
  if (rest.startsWith("'")) return new HonuaValidationError(`Unterminated string literal in where clause: ${clause}`);
  if (rest.startsWith('"')) return new HonuaValidationError(`Invalid quoted identifier in where clause: ${clause}`);
  return new HonuaValidationError(`Unsupported SQL where clause syntax near "${rest.slice(0, EXCERPT_LENGTH)}"`);
}

export function tokenizeWhere(clause: string): WhereToken[] {
  const tokens: WhereToken[] = [];
  let at = 0;
  while (at < clause.length) {
    LEXEME.lastIndex = at;
    const match = LEXEME.exec(clause);
    if (!match?.groups) throw unreadable(clause.slice(at), clause);
    if (!match.groups.space) tokens.push(tokenOf(match.groups, clause));
    at += match[0].length;
  }
  return tokens;
}
