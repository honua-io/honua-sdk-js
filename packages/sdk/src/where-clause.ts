import type { Feature, Geometry } from "geojson";
import { compareCells, isSameValue } from "./cell-value.js";
import { HonuaValidationError } from "./errors.js";
import { getProperty, matchLike } from "./filter.js";
import { type Answer, joinAnswers, opposite } from "./sql-answer.js";
import { type WhereToken, tokenizeWhere } from "./where-tokens.js";

type Row = Feature<Geometry | null> | Record<string, unknown>;
type WhereCondition = (row: Row) => Answer;
type WhereOperand = (row: Row) => unknown;

const COMPARISONS: Readonly<Record<string, (left: unknown, right: unknown) => boolean>> = {
  "=": (left, right) => isSameValue(left, right),
  "<>": (left, right) => !isSameValue(left, right),
  "!=": (left, right) => !isSameValue(left, right),
  "<": (left, right) => compareCells(left, right) < 0,
  "<=": (left, right) => compareCells(left, right) <= 0,
  ">": (left, right) => compareCells(left, right) > 0,
  ">=": (left, right) => compareCells(left, right) >= 0,
};

const not =
  (condition: WhereCondition): WhereCondition =>
  (row) =>
    opposite(condition(row));

const join =
  (op: "and" | "or", conditions: readonly WhereCondition[]): WhereCondition =>
  (row) =>
    joinAnswers(op, conditions, (condition) => condition(row));

const comparison =
  (operator: string, leftOf: WhereOperand, rightOf: WhereOperand): WhereCondition =>
  (row) => {
    const [left, right] = [leftOf(row), rightOf(row)];
    return left == null || right == null ? null : COMPARISONS[operator](left, right);
  };

const isText = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

const MAX_WHERE_DEPTH = 64;

class WhereParser {
  private readonly tokens: readonly WhereToken[];
  private at = 0;
  private depth = 0;

  constructor(private readonly clause: string) {
    this.tokens = tokenizeWhere(clause);
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_WHERE_DEPTH) this.fail("nesting too deep");
  }

  parse(): WhereCondition {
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

  private parseOr(): WhereCondition {
    const any = [this.parseAnd()];
    while (this.take("kw", "OR")) any.push(this.parseAnd());
    return any.length === 1 ? any[0] : join("or", any);
  }

  private parseAnd(): WhereCondition {
    const all = [this.parseNot()];
    while (this.take("kw", "AND")) all.push(this.parseNot());
    return all.length === 1 ? all[0] : join("and", all);
  }

  private parseNot(): WhereCondition {
    if (!this.take("kw", "NOT")) return this.parsePrimary();
    this.enter();
    const inner = this.parseNot();
    this.depth -= 1;
    return not(inner);
  }

  private parsePrimary(): WhereCondition {
    if (this.take("punct", "(")) {
      this.enter();
      const inner = this.parseOr();
      this.expect(")");
      this.depth -= 1;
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

  private parseIsNull(operand: WhereOperand): WhereCondition {
    const isNegated = this.take("kw", "NOT");
    const token = this.tokens[this.at];
    if (token?.kind !== "literal" || token.value !== null) this.fail("expected NULL");
    this.at += 1;
    return (row) => (operand(row) == null) !== isNegated;
  }

  /** The conditions that can follow NOT. */
  private parseMatch(operand: WhereOperand): WhereCondition | undefined {
    if (this.take("kw", "IN")) return this.parseIn(operand);
    if (this.take("kw", "BETWEEN")) return this.parseBetween(operand);
    if (this.take("kw", "LIKE")) return this.parseLike(operand, String);
    if (this.take("kw", "ILIKE")) return this.parseLike(operand, (value) => String(value).toLowerCase());
    return undefined;
  }

  private parseIn(operand: WhereOperand): WhereCondition {
    this.expect("(");
    const items: WhereOperand[] = [];
    if (!this.take("punct", ")")) {
      do items.push(this.parseOperand());
      while (this.take("punct", ","));
      this.expect(")");
    }
    return join(
      "or",
      items.map((item) => comparison("=", operand, item)),
    );
  }

  private parseBetween(operand: WhereOperand): WhereCondition {
    const low = this.parseOperand();
    if (!this.take("kw", "AND")) this.fail("expected AND");
    const high = this.parseOperand();
    return join("and", [comparison(">=", operand, low), comparison("<=", operand, high)]);
  }

  private parseLike(operand: WhereOperand, textOf: (value: unknown) => string): WhereCondition {
    const pattern = this.parseOperand();
    return (row) => {
      const [value, wanted] = [operand(row), pattern(row)];
      if (value == null || wanted == null) return null;
      return isText(value) && typeof wanted === "string" && matchLike(textOf(value), textOf(wanted));
    };
  }

  private parseComparison(operand: WhereOperand): WhereCondition | undefined {
    const token = this.tokens[this.at];
    if (token?.kind !== "op") return undefined;
    this.at += 1;
    return comparison(token.value, operand, this.parseOperand());
  }

  private constantOf(token: WhereToken): WhereCondition {
    const { value } = token;
    if (typeof value !== "boolean") this.fail("unsupported predicate");
    return () => value;
  }
}

/** As in a database, no comparison with a missing value selects a row, and neither does the opposite of one. */
export function compileWherePredicate(clause: string): (row: Row) => boolean {
  const condition = new WhereParser(clause).parse();
  return (row) => condition(row) === true;
}
