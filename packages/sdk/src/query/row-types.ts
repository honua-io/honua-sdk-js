import { HonuaValidationError } from "../errors.js";
import type { SourceField } from "../types.js";

const VALID_TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VALID_PROP_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export interface RowFieldSchema extends SourceField {
  readonly codedValues?: readonly (string | number)[];
}

export interface RowTypeOptions {
  readonly typeName?: string;
  readonly exportDeclaration?: boolean;
}

function mapFieldType(field: RowFieldSchema): string {
  if (field.codedValues?.length) {
    return field.codedValues
      .map((value) => (typeof value === "string" ? JSON.stringify(value) : String(value)))
      .join(" | ");
  }
  switch (field.type) {
    case "string":
    case "guid":
    case "date":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "geometry":
      return "import('geojson').Geometry | null";
    default:
      return "unknown";
  }
}

function formatPropertyLine(field: RowFieldSchema): string {
  const key = VALID_PROP_NAME.test(field.name) ? field.name : JSON.stringify(field.name);
  const baseType = mapFieldType(field);
  const fullType = field.nullable && !baseType.includes("null") ? `${baseType} | null` : baseType;
  const doc = field.alias && field.alias !== field.name ? `  /** ${field.alias.replaceAll("*/", "* /")} */\n` : "";
  return `${doc}  readonly ${key}: ${fullType};`;
}

/** Generate a strict TypeScript row interface declaration from a layer's field metadata. */
export function generateRowTypes(fields: readonly RowFieldSchema[], options: RowTypeOptions = {}): string {
  const typeName = options.typeName ?? "LayerRow";
  if (!VALID_TYPE_NAME.test(typeName)) {
    throw new HonuaValidationError(`Invalid TypeScript interface name: "${typeName}"`);
  }
  const keyword = options.exportDeclaration === false ? "interface" : "export interface";
  const body = fields.map(formatPropertyLine).join("\n");
  return body
    ? `${keyword} ${typeName} extends Record<string, unknown> {\n${body}\n}\n`
    : `${keyword} ${typeName} extends Record<string, unknown> {}\n`;
}
