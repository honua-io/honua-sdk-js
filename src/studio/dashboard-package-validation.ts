/**
 * Structural validation of the dashboard package. Every rule comes from
 * `schemas/honua-dashboard-package.v1.json` through the generated validator;
 * this module only translates the schema's errors into the stable diagnostic
 * codes hosts switch on.
 *
 * @module
 */
import { HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS } from "./generated/dashboard-package-schema-meta.js";
import validateAgainstSchema from "./generated/dashboard-package-schema-validator.js";
import type { StudioPackageDiagnostic } from "./validation.js";

interface SchemaValidationError {
  readonly instancePath?: string;
  readonly schemaPath?: string;
  readonly keyword?: string;
  readonly params?: { readonly missingProperty?: string; readonly propertyName?: string };
  /** Set by Ajv on errors raised while checking a property name. */
  readonly propertyName?: string;
  readonly message?: string;
}

type SchemaValidator = typeof validateAgainstSchema & { errors?: readonly SchemaValidationError[] | null };

/** Paths the family-agnostic base checks already report under their own codes. */
const BASE_CHECKED_PATHS = new Set(["packageId", "format"]);

const WIDGET_PATH = /^layout\.widgets\[(\d+)\](\.id|\.kind)?$/;

/** `/layout/widgets/0/id` → `layout.widgets[0].id`. */
export function jsonPointerToPath(pointer: string): string {
  let path = "";
  for (const rawSegment of pointer.split("/").slice(1)) {
    const segment = rawSegment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (segment !== "" && [...segment].every((character) => character >= "0" && character <= "9")) {
      path += `[${segment}]`;
    } else {
      path += path.length === 0 ? segment : `.${segment}`;
    }
  }
  return path;
}

function errorPath(error: SchemaValidationError): string {
  const path = jsonPointerToPath(error.instancePath ?? "");
  const named = error.params?.missingProperty ?? error.propertyName ?? error.params?.propertyName;
  if (!named) return path;
  return path ? `${path}.${named}` : named;
}

function forbiddenFieldDiagnostic(error: SchemaValidationError, path: string): StudioPackageDiagnostic | undefined {
  const schemaPath = error.schemaPath ?? "";
  if (schemaPath.includes("/embeddedMapFields/")) {
    return {
      code: "embedded-dashboard-map-package",
      severity: "error",
      message: "dashboard package must reference a portable map through mapPackageId rather than embed mapPackage.",
      path,
    };
  }
  if (schemaPath.includes("/serverOwnedFields/")) {
    return {
      code: "dashboard-lifecycle-field",
      severity: "error",
      message: `dashboard package must not carry server-owned lifecycle field "${path}".`,
      path,
    };
  }
  return undefined;
}

function widgetDiagnostic(path: string): StudioPackageDiagnostic | undefined {
  const match = WIDGET_PATH.exec(path);
  if (!match) return undefined;
  if (match[2] === ".id") {
    return {
      code: "missing-dashboard-widget-id",
      severity: "error",
      message: "Each dashboard widget must carry a non-empty id.",
      path,
    };
  }
  if (match[2] === ".kind") {
    return {
      code: "invalid-dashboard-widget-kind",
      severity: "error",
      message: "Each dashboard widget must carry a supported kind.",
      path,
      detail: { supported: [...HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS] },
    };
  }
  return {
    code: "invalid-dashboard-widget",
    severity: "error",
    message: "Each dashboard widget must be a JSON object.",
    path,
  };
}

const FIXED_PATH_DIAGNOSTICS: Readonly<Record<string, Omit<StudioPackageDiagnostic, "severity">>> = {
  data: { code: "missing-dashboard-data", message: "dashboard package data must be a JSON object.", path: "data" },
  "data.sourceId": {
    code: "missing-dashboard-source-id",
    message: "dashboard package data.sourceId must be a non-empty string.",
    path: "data.sourceId",
  },
  layout: {
    code: "missing-dashboard-layout",
    message: "dashboard package layout.widgets must be an array.",
    path: "layout.widgets",
  },
  "layout.widgets": {
    code: "missing-dashboard-layout",
    message: "dashboard package layout.widgets must be an array.",
    path: "layout.widgets",
  },
  "layout.kind": {
    code: "invalid-dashboard-layout-kind",
    message: 'dashboard package layout.kind must be "operations-dashboard".',
    path: "layout.kind",
  },
};

function schemaErrorToDiagnostic(error: SchemaValidationError): StudioPackageDiagnostic | undefined {
  const path = errorPath(error);
  if (BASE_CHECKED_PATHS.has(path) && error.keyword !== "not") return undefined;
  if (error.keyword === "propertyNames") return undefined;
  if (error.keyword === "not") return forbiddenFieldDiagnostic(error, path);
  const fixed = FIXED_PATH_DIAGNOSTICS[path];
  if (fixed) return { ...fixed, severity: "error" };
  return (
    widgetDiagnostic(path) ?? {
      code: "dashboard-schema-violation",
      severity: "error",
      message: `dashboard package does not satisfy honua-dashboard-package.v1 at ${path || "(root)"}${
        error.message ? `: ${error.message}` : ""
      }.`,
      ...(path ? { path } : {}),
      detail: { keyword: error.keyword, schemaPath: error.schemaPath },
    }
  );
}

/** One diagnostic per distinct code and path the schema rejects; empty when the package satisfies it. */
export function dashboardSchemaDiagnostics(value: unknown): StudioPackageDiagnostic[] {
  const validator = validateAgainstSchema as SchemaValidator;
  if (validator(value)) return [];
  const byKey = new Map<string, StudioPackageDiagnostic>();
  for (const error of validator.errors ?? []) {
    const diagnostic = schemaErrorToDiagnostic(error);
    if (!diagnostic) continue;
    const key = `${diagnostic.code}\u0000${diagnostic.path ?? ""}`;
    if (!byKey.has(key)) byKey.set(key, diagnostic);
  }
  return [...byKey.values()];
}
