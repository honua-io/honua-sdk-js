import type { Feature, Geometry } from "geojson";
import { comparableCell, compareCells } from "./cell-value.js";
import { HonuaValidationError } from "./errors.js";
import { getProperty, matchLike } from "./filter.js";
import { type WhereToken, tokenizeWhere } from "./where-tokens.js";

type Row = Feature<Geometry | null> | Record<string, unknown>;
type WherePredicate = (row: Row) => boolean;
type WhereOperand = (row: Row) => unknown;

const COMPARISONS: Readonly<Record<string, (left: unknown, right: unknown) => boolean>> = {
  "=": (left, right) => comparableCell(left) === comparableCell(right),
  "<>": (left, right) => comparableCell(left) !== comparableCell(right),
  "!=": (left, right) => comparableCell(left) !== comparableCell(right),
  "<": (left, right) => compareCells(left, right) < 0,
  "<=": (left, right) => compareCells(left, right) <= 0,
  ">": (left, right) => compareCells(left, right) > 0,
  ">=": (left, right) => compareCells(left, right) >= 0,
};

const not =
  (predicate: WherePredicate): WherePredicate =>
  (row) =>
    !predicate(row);

const isText = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

class WhereParser {
  private readonly tokens: readonly WhereToken[];
  private at = 0;

  constructor(private readonly clause: string) {
    this.tokens = tokenizeWhere(clause);
  }

  parse(): WherePredicate {
    if (this.tokens.length === 0) return () => true;
    const predicate = this.parseOr();
    if (this.at < this.tokens.length) this.fail("trailing tokens");
    return predicate;
  }

  private fail(reason: string): never {
    throw new HonuaValidationError(`Invalid SQL where clause (${reason}): ${this.clause}`);
  }

  private take(kind: "kw" | "punct", value: string): boolean {
    const token = this.tokens[this.at];
    const isNext = token?.kind === kind && token.value === value;
    if (isNext) this.at += 1;
    return isNext;
  }

  private expect(value: "(" | ")"): void {
    if (!this.take("punct", value)) this.fail(`expected "${value}"`);
  }

  private parseOr(): WherePredicate {
    const any = [this.parseAnd()];
    while (this.take("kw", "OR")) any.push(this.parseAnd());
    return any.length === 1 ? any[0] : (row) => any.some((predicate) => predicate(row));
  }

  private parseAnd(): WherePredicate {
    const all = [this.parseNot()];
    while (this.take("kw", "AND")) all.push(this.parseNot());
    return all.length === 1 ? all[0] : (row) => all.every((predicate) => predicate(row));
  }

  private parseNot(): WherePredicate {
    return this.take("kw", "NOT") ? not(this.parseNot()) : this.parsePrimary();
  }

  private parsePrimary(): WherePredicate {
    if (this.take("punct", "(")) {
      const inner = this.parseOr();
      this.expect(")");
      return inner;
    }
    const first = this.tokens[this.at];
    const operand = this.parseOperand();
    if (this.take("kw", "IS")) return this.parseIsNull(operand);
    const isNegated = this.take("kw", "NOT");
    const matches = this.parseMatch(operand);
    if (matches) return isNegated ? not(matches) : matches;
    if (isNegated) this.fail("unexpected NOT");
    return this.parseComparison(operand) ?? this.constantOf(first);
  }

  private parseOperand(): WhereOperand {
    const token = this.tokens[this.at];
    if (!token) this.fail("unexpected end");
    if (token.kind !== "literal" && token.kind !== "ident") this.fail("unsupported expression");
    this.at += 1;
    const { kind, value } = token;
    return kind === "literal" ? () => value : (row) => getProperty(row, value);
  }

  private parseIsNull(operand: WhereOperand): WherePredicate {
    const isNegated = this.take("kw", "NOT");
    const token = this.tokens[this.at];
    if (token?.kind !== "literal" || token.value !== null) this.fail("expected NULL");
    this.at += 1;
    return (row) => (operand(row) == null) !== isNegated;
  }

  /** The conditions that can follow NOT. */
  private parseMatch(operand: WhereOperand): WherePredicate | undefined {
    if (this.take("kw", "IN")) return this.parseIn(operand);
    if (this.take("kw", "BETWEEN")) return this.parseBetween(operand);
    if (this.take("kw", "LIKE")) return this.parseLike(operand, String);
    if (this.take("kw", "ILIKE")) return this.parseLike(operand, (value) => String(value).toLowerCase());
    return undefined;
  }

  private parseIn(operand: WhereOperand): WherePredicate {
    this.expect("(");
    const items: WhereOperand[] = [];
    if (!this.take("punct", ")")) {
      do items.push(this.parseOperand());
      while (this.take("punct", ","));
      this.expect(")");
    }
    return (row) => {
      const value = comparableCell(operand(row));
      return items.some((item) => comparableCell(item(row)) === value);
    };
  }

  private parseBetween(operand: WhereOperand): WherePredicate {
    const low = this.parseOperand();
    if (!this.take("kw", "AND")) this.fail("expected AND");
    const high = this.parseOperand();
    return (row) => {
      const value = operand(row);
      return compareCells(value, low(row)) >= 0 && compareCells(value, high(row)) <= 0;
    };
  }

  private parseLike(operand: WhereOperand, textOf: (value: unknown) => string): WherePredicate {
    const pattern = this.parseOperand();
    return (row) => {
      const [value, wanted] = [operand(row), pattern(row)];
      return isText(value) && typeof wanted === "string" && matchLike(textOf(value), textOf(wanted));
    };
  }

  private parseComparison(operand: WhereOperand): WherePredicate | undefined {
    const token = this.tokens[this.at];
    if (token?.kind !== "op") return undefined;
    this.at += 1;
    const other = this.parseOperand();
    const compare = COMPARISONS[token.value];
    return (row) => {
      const [left, right] = [operand(row), other(row)];
      return left != null && right != null && compare(left, right);
    };
  }

  private constantOf(token: WhereToken): WherePredicate {
    const { value } = token;
    if (typeof value !== "boolean") this.fail("unsupported predicate");
    return () => value;
  }
}

export const compileWherePredicate = (clause: string): WherePredicate => new WhereParser(clause).parse();
