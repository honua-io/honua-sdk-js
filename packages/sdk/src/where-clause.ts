import type { Feature, Geometry } from "geojson";
import { comparableCell, compareCells } from "./cell-value.js";
import { HonuaValidationError } from "./errors.js";
import { getProperty, matchLike } from "./filter.js";

type WhereToken =
  | { readonly kind: "op"; readonly value: string }
  | { readonly kind: "punct"; readonly value: "(" | ")" | "," }
  | { readonly kind: "kw"; readonly value: string }
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "literal"; readonly value: string | number | boolean | null };

const WHERE_KEYWORDS = new Set(["AND", "OR", "NOT", "IS", "NULL", "IN", "BETWEEN", "LIKE", "ILIKE", "TRUE", "FALSE"]);

function tokenizeWhere(clause: string): WhereToken[] {
  const tokens: WhereToken[] = [];
  let i = 0;
  while (i < clause.length) {
    const ch = clause[i];
    if (ch <= " ") {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === ",") {
      tokens.push({ kind: "punct", value: ch });
      i += 1;
      continue;
    }
    const two = clause.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>" || two === "!=") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if (ch === "=" || ch === "<" || ch === ">") {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "'") {
      let str = "";
      i += 1;
      let closed = false;
      while (i < clause.length) {
        if (clause[i] === "'") {
          if (clause[i + 1] === "'") {
            str += "'";
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          str += clause[i];
          i += 1;
        }
      }
      if (!closed) throw new HonuaValidationError(`Unterminated string literal in where clause: ${clause}`);
      tokens.push({ kind: "literal", value: str });
      continue;
    }
    if (ch === '"') {
      let ident = "";
      i += 1;
      let closed = false;
      while (i < clause.length) {
        if (clause[i] === '"') {
          if (clause[i + 1] === '"') {
            ident += '"';
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          ident += clause[i];
          i += 1;
        }
      }
      if (!closed || !ident) throw new HonuaValidationError(`Invalid quoted identifier in where clause: ${clause}`);
      tokens.push({ kind: "ident", value: ident });
      continue;
    }
    if (
      (ch >= "0" && ch <= "9") ||
      (ch === "-" && i + 1 < clause.length && clause[i + 1] >= "0" && clause[i + 1] <= "9")
    ) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < clause.length && clause[i] >= "0" && clause[i] <= "9") i += 1;
      if (clause[i] === ".") {
        i += 1;
        while (i < clause.length && clause[i] >= "0" && clause[i] <= "9") i += 1;
      }
      const digits = clause.slice(start, i);
      const num = Number(digits);
      if (!Number.isFinite(num)) throw new HonuaValidationError(`Invalid numeric literal in where clause: ${clause}`);
      const isLongWholeNumber = !Number.isSafeInteger(num) && /^-?\d+$/.test(digits);
      tokens.push({ kind: "literal", value: isLongWholeNumber ? String(BigInt(digits)) : num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < clause.length && /[A-Za-z0-9_.-]/.test(clause[i])) i += 1;
      const word = clause.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        tokens.push({ kind: "literal", value: upper === "TRUE" });
      } else if (upper === "NULL") {
        tokens.push({ kind: "literal", value: null });
      } else if (WHERE_KEYWORDS.has(upper)) {
        tokens.push({ kind: "kw", value: upper });
      } else {
        tokens.push({ kind: "ident", value: word });
      }
      continue;
    }
    throw new HonuaValidationError(`Unsupported SQL where clause syntax near "${clause.slice(i, i + 12)}"`);
  }
  return tokens;
}

type WherePredicate = (feature: Feature<Geometry | null> | Record<string, unknown>) => boolean;
type WhereOperand = (feature: Feature<Geometry | null> | Record<string, unknown>) => unknown;

export function compileWherePredicate(clause: string): WherePredicate {
  const tokens = tokenizeWhere(clause);
  if (tokens.length === 0) return () => true;
  let pos = 0;
  function fail(reason: string): never {
    throw new HonuaValidationError(`Invalid SQL where clause (${reason}): ${clause}`);
  }

  const peek = (): WhereToken | undefined => tokens[pos];
  const consume = (): WhereToken => {
    const tok = tokens[pos];
    pos += 1;
    return tok;
  };
  const matchKw = (kw: string): boolean => {
    const tok = peek();
    if (tok?.kind === "kw" && tok.value === kw) {
      pos += 1;
      return true;
    }
    return false;
  };

  function parseOperand(): { readonly eval: WhereOperand; readonly literalBool?: boolean } {
    const tok = peek();
    if (!tok) fail("unexpected end");
    if (tok.kind === "literal") {
      consume();
      const val = tok.value;
      return { eval: () => val, ...(typeof val === "boolean" ? { literalBool: val } : {}) };
    }
    if (tok.kind === "ident") {
      consume();
      const field = tok.value;
      return { eval: (f) => getProperty(f, field) };
    }
    fail("unsupported expression");
  }

  function parseOr(): WherePredicate {
    let left = parseAnd();
    while (matchKw("OR")) {
      const right = parseAnd();
      const prev = left;
      left = (f) => prev(f) || right(f);
    }
    return left;
  }

  function parseAnd(): WherePredicate {
    let left = parseNot();
    while (matchKw("AND")) {
      const right = parseNot();
      const prev = left;
      left = (f) => prev(f) && right(f);
    }
    return left;
  }

  function parseNot(): WherePredicate {
    if (matchKw("NOT")) {
      const inner = parseNot();
      return (f) => !inner(f);
    }
    return parsePrimary();
  }

  function parsePrimary(): WherePredicate {
    const tok = peek();
    if (tok?.kind === "punct" && tok.value === "(") {
      consume();
      const inner = parseOr();
      const close = peek();
      if (close?.kind !== "punct" || close.value !== ")") fail('expected ")"');
      consume();
      return inner;
    }

    const lhs = parseOperand();

    if (matchKw("IS")) {
      const negated = matchKw("NOT");
      const next = peek();
      if (next?.kind !== "literal" || next.value !== null) fail("expected NULL");
      consume();
      return (f) => {
        const v = lhs.eval(f);
        const isNil = v === null || v === undefined;
        return negated ? !isNil : isNil;
      };
    }

    const negated = matchKw("NOT");
    if (matchKw("IN")) {
      const open = peek();
      if (open?.kind !== "punct" || open.value !== "(") fail('expected "("');
      consume();
      const items: WhereOperand[] = [];
      if (peek()?.kind !== "punct" || (peek() as { value: string }).value !== ")") {
        do {
          items.push(parseOperand().eval);
        } while (peek()?.kind === "punct" && (peek() as { value: string }).value === "," && Boolean(consume()));
      }
      const close = peek();
      if (close?.kind !== "punct" || close.value !== ")") fail('expected ")"');
      consume();
      return (f) => {
        const v = comparableCell(lhs.eval(f));
        const matched = items.some((item) => comparableCell(item(f)) === v);
        return negated ? !matched : matched;
      };
    }

    if (matchKw("BETWEEN")) {
      const low = parseOperand().eval;
      if (!matchKw("AND")) fail("expected AND");
      const high = parseOperand().eval;
      return (f) => {
        const v = lhs.eval(f);
        const matched = compareCells(v, low(f)) >= 0 && compareCells(v, high(f)) <= 0;
        return negated ? !matched : matched;
      };
    }

    const ignoresCase = matchKw("ILIKE");
    if (ignoresCase || matchKw("LIKE")) {
      const comparable = (text: string) => (ignoresCase ? text.toLowerCase() : text);
      const pat = parseOperand().eval;
      return (f) => {
        const v = lhs.eval(f);
        const p = pat(f);
        const matched =
          (typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
          typeof p === "string" &&
          matchLike(comparable(String(v)), comparable(p));
        return negated ? !matched : matched;
      };
    }

    if (negated) fail("unexpected NOT");

    const opTok = peek();
    if (opTok?.kind === "op") {
      consume();
      const rhs = parseOperand().eval;
      const op = opTok.value;
      return (f) => {
        const lv = lhs.eval(f);
        const rv = rhs(f);
        if (lv === null || lv === undefined || rv === null || rv === undefined) return false;
        if (op === "=") return comparableCell(lv) === comparableCell(rv);
        if (op === "<>" || op === "!=") return comparableCell(lv) !== comparableCell(rv);
        const order = compareCells(lv, rv);
        if (op === "<") return order < 0;
        if (op === "<=") return order <= 0;
        if (op === ">") return order > 0;
        return order >= 0;
      };
    }

    if (lhs.literalBool !== undefined) {
      const b = lhs.literalBool;
      return () => b;
    }

    fail("unsupported predicate");
  }

  const predicate = parseOr();
  if (pos < tokens.length) fail("trailing tokens");
  return predicate;
}
