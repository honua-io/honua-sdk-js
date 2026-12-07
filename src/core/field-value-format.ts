/**
 * One display formatter for attribute values, shared by popups, inspection
 * templates and the feature table: coded-value domains show their names,
 * date fields show dates, and null shows blank.
 *
 * @module
 */

/** The schema facts the formatter reads from a field. */
export interface FormattableField {
  readonly type?: string;
  readonly domain?: {
    readonly type?: string;
    readonly codedValues?: readonly { readonly name?: string; readonly code: unknown }[];
  } | null;
}

/** A named field with the schema facts the formatter reads. */
export interface DescribedField extends FormattableField {
  readonly name: string;
}

/** Formats a date value; an application context's `formatDate` fits. */
export type FieldDateFormatter = (value: Date) => string;

const DATE_FIELD_TYPES = new Set([
  "date",
  "date-time",
  "timestamp-offset",
  "esrifieldtypedate",
  "esrifieldtypedateonly",
  "esrifieldtypetimestampoffset",
]);

/** Display text for one attribute value, using its field's type and domain when known. */
export function formatFieldValue(
  value: unknown,
  field: FormattableField | undefined,
  formatDate: FieldDateFormatter = (date) => date.toISOString(),
): string {
  if (value === null || value === undefined) return "";
  const codedName = codedValueName(value, field);
  if (codedName !== undefined) return codedName;
  const date = isDateField(field) ? dateOf(value) : undefined;
  if (date) return formatDate(date);
  return formatScalar(value);
}

function codedValueName(value: unknown, field: FormattableField | undefined): string | undefined {
  const domain = field?.domain;
  if (domain?.type !== "codedValue" && domain?.type !== "coded-value") return undefined;
  return domain.codedValues?.find((entry) => String(entry.code) === String(value))?.name;
}

function isDateField(field: FormattableField | undefined): boolean {
  return DATE_FIELD_TYPES.has((field?.type ?? "").toLowerCase());
}

function dateOf(value: unknown): Date | undefined {
  const date =
    value instanceof Date
      ? value
      : typeof value === "number" || typeof value === "string"
        ? new Date(value)
        : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

function formatScalar(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "[unavailable]";
    }
  }
  return String(value);
}
