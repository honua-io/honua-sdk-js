import { HonuaSdkError } from "../core/error-envelope.js";
/**
 * Authoring helpers for the Studio dashboard package and the read-only path
 * renderers use to consume one.
 *
 * Writers build a package through {@link createDashboardPackage} and the
 * widget helpers, then emit bytes with {@link serializeDashboardPackage},
 * which refuses anything the v1 schema rejects. Readers call
 * {@link readDashboardPackage}: it validates and hands back the bytes it was
 * given, untouched, so a consumer never rewrites or downgrades the authored
 * artifact.
 *
 * @experimental
 * @module
 */
import type {
  HonuaGeneratedAppDataBinding,
  HonuaGeneratedAppFieldBinding,
  HonuaGeneratedAppLayout,
  HonuaGeneratedAppWidget,
} from "../generated-app/manifest.js";
import type { HonuaMapDocument } from "../runtime/map-package.js";
import { HONUA_DASHBOARD_PACKAGE_FORMAT_V1, type HonuaDashboardPackage } from "./types.js";
import { validateStudioPackage } from "./validate.js";
import type { StudioPackageDiagnostic } from "./validation.js";

/** What an author supplies; `format` and an empty layout are filled in. */
export interface HonuaDashboardPackageInput {
  readonly packageId: string;
  readonly title?: string;
  readonly description?: string;
  readonly data: HonuaGeneratedAppDataBinding;
  readonly mapPackageId?: string;
  readonly layout?: HonuaGeneratedAppLayout;
  readonly bindings?: HonuaGeneratedAppFieldBinding;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Thrown when an authoring helper would produce a package the v1 schema rejects. */
export class HonuaDashboardPackageError extends HonuaSdkError {
  public readonly diagnostics: readonly StudioPackageDiagnostic[];

  public constructor(message: string, diagnostics: readonly StudioPackageDiagnostic[]) {
    super("app.studio.dashboard-package", message);
    this.name = "HonuaDashboardPackageError";
    this.diagnostics = diagnostics;
  }
}

/** The result of reading authored bytes: validity, diagnostics, the parsed package and the untouched bytes. */
export interface HonuaDashboardPackageReadResult {
  readonly valid: boolean;
  readonly diagnostics: readonly StudioPackageDiagnostic[];
  readonly pkg?: HonuaDashboardPackage;
  readonly bytes: string;
}

function assertValid(pkg: unknown, action: string): HonuaDashboardPackage {
  const response = validateStudioPackage<HonuaDashboardPackage>("dashboard", pkg);
  if (!response.valid || !response.pkg) {
    const codes = response.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
    throw new HonuaDashboardPackageError(`Cannot ${action}: ${codes.join(", ")}.`, response.diagnostics);
  }
  return response.pkg;
}

const CANONICAL_ORDER = [
  "packageId",
  "format",
  "title",
  "description",
  "data",
  "mapPackageId",
  "layout",
  "bindings",
  "metadata",
] as const;

/** Known properties in canonical order, then any additive properties in the order they arrived. */
function inCanonicalOrder(pkg: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const ordered: Record<string, unknown> = {};
  for (const key of CANONICAL_ORDER) if (pkg[key] !== undefined) ordered[key] = pkg[key];
  for (const [key, value] of Object.entries(pkg)) if (!Object.hasOwn(ordered, key)) ordered[key] = value;
  return ordered;
}

/** Builds a v1 dashboard package in the canonical property order. */
export function createDashboardPackage(input: HonuaDashboardPackageInput): HonuaDashboardPackage {
  return assertValid(
    inCanonicalOrder({
      ...input,
      format: HONUA_DASHBOARD_PACKAGE_FORMAT_V1,
      layout: input.layout ?? { kind: "operations-dashboard", widgets: [] },
    }),
    "create the dashboard package",
  );
}

function withWidgets(
  pkg: HonuaDashboardPackage,
  widgets: readonly HonuaGeneratedAppWidget[],
  action: string,
): HonuaDashboardPackage {
  return assertValid(inCanonicalOrder({ ...pkg, layout: { ...pkg.layout, widgets } }), action);
}

/** Appends a widget. A widget id already in the layout is refused rather than replaced. */
export function addDashboardWidget(pkg: HonuaDashboardPackage, widget: HonuaGeneratedAppWidget): HonuaDashboardPackage {
  if (pkg.layout.widgets.some((existing) => existing.id === widget.id)) {
    throw new HonuaDashboardPackageError(`Cannot add widget "${widget.id}": the layout already has one.`, []);
  }
  return withWidgets(pkg, [...pkg.layout.widgets, widget], `add widget "${widget.id}"`);
}

/** Removes the widget with `widgetId`; the package is returned unchanged when there is none. */
export function removeDashboardWidget(pkg: HonuaDashboardPackage, widgetId: string): HonuaDashboardPackage {
  const widgets = pkg.layout.widgets.filter((widget) => widget.id !== widgetId);
  return widgets.length === pkg.layout.widgets.length ? pkg : withWidgets(pkg, widgets, `remove widget "${widgetId}"`);
}

/**
 * Points the dashboard at a portable map artifact by its `mapPackageId`.
 * Passing the map document itself takes only its id; the map is never copied in.
 */
export function referenceDashboardMap(
  pkg: HonuaDashboardPackage,
  map: Pick<HonuaMapDocument, "mapPackageId"> | string,
): HonuaDashboardPackage {
  const mapPackageId = typeof map === "string" ? map : map.mapPackageId;
  return assertValid(inCanonicalOrder({ ...pkg, mapPackageId }), "reference the map package");
}

/** The canonical bytes of a valid package: two-space JSON in its own property order, newline-terminated. */
export function serializeDashboardPackage(pkg: HonuaDashboardPackage): string {
  const bytes = `${JSON.stringify(assertValid(pkg, "serialize the dashboard package"), null, 2)}\n`;
  // JSON.stringify runs toJSON hooks, so the bytes, not the object, are what must satisfy the schema.
  assertValid(JSON.parse(bytes), "serialize the dashboard package");
  return bytes;
}

/**
 * The read-only consumer path. Validates authored bytes and returns them as
 * given; unknown additive properties survive, and an unknown or missing
 * format fails closed with the validator's diagnostics.
 */
export function readDashboardPackage(bytes: string): HonuaDashboardPackageReadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes);
  } catch {
    const diagnostic: StudioPackageDiagnostic = {
      code: "invalid-package",
      severity: "error",
      message: "dashboard package bytes are not JSON.",
    };
    return { valid: false, diagnostics: [diagnostic], bytes };
  }
  const response = validateStudioPackage<HonuaDashboardPackage>("dashboard", parsed);
  return {
    valid: response.valid,
    diagnostics: response.diagnostics,
    ...(response.valid && response.pkg ? { pkg: response.pkg } : {}),
    bytes,
  };
}
