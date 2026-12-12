export interface MigrationFinding {
  readonly rule: string;
  readonly match: string;
  readonly suggestion: string;
}

const MIGRATION_RULES: readonly { readonly rule: string; readonly pattern: RegExp; readonly suggestion: string }[] = [
  {
    rule: "arcgis-core-import",
    pattern: /from\s+["']@arcgis\/core\/([^"']+)["']/g,
    suggestion: 'Import from "@honua/sdk" (or "@honua/migrate" for drop-in compat)',
  },
  {
    rule: "legacy-sdk-package",
    pattern: /from\s+["']@honua\/sdk-js(?:\/[^"']*)?["']/g,
    suggestion: 'Replace "@honua/sdk-js" imports with "@honua/sdk" or "@honua/ui"',
  },
  {
    rule: "legacy-esri-fields",
    pattern: /\b(outFields|outSr|outSR|maxRecordCount|esriGeometry\w+|esriSpatialRel\w+)\b/g,
    suggestion: "Use protocol-neutral HonuaQuery fields (`fields`, `crs`, `limit`, GeoJSON geometry)",
  },
  {
    rule: "legacy-raw-maplibre",
    pattern: /\.raw\(\s*["']maplibre["']\s*\)/g,
    suggestion: "Use `mounted.map` directly on Honua v1 MountedMap",
  },
];

export function scanArcGisUsage(sourceCode: string): readonly MigrationFinding[] {
  const findings: MigrationFinding[] = [];
  for (const entry of MIGRATION_RULES) {
    entry.pattern.lastIndex = 0;
    let m: RegExpExecArray | null = entry.pattern.exec(sourceCode);
    while (m !== null) {
      findings.push({ rule: entry.rule, match: m[0], suggestion: entry.suggestion });
      m = entry.pattern.exec(sourceCode);
    }
  }
  return findings;
}

export function migrateToHonuaV1(sourceCode: string): string {
  return sourceCode
    .replace(/from\s+["']@honua\/sdk-js(?:\/runtime|\/honua|\/map)?["']/g, 'from "@honua/sdk"')
    .replace(/\.raw\(\s*["']maplibre["']\s*\)/g, ".map")
    .replace(/\bmaxRecordCount\b/g, "limit")
    .replace(/\boutFields\b/g, "fields");
}
