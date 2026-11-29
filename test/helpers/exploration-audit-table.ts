import type { HonuaExplorationBindingAuditRow } from "../../src/controls/exploration-audit.js";

function list(values: readonly string[]): string {
  return values.length === 0 ? "none" : values.map((value) => `\`${value}\``).join(", ");
}

/** One audit row as the docs table line `docs/exploration-binding.md` carries. */
export function explorationAuditTableLine(row: HonuaExplorationBindingAuditRow): string {
  const binding = row.attributeBinding ? "yes" : "no";
  return `| \`${row.id}\` | ${binding} | ${list(row.publishes)} | ${list(row.follows)} | ${list(row.events)} | ${list(row.verbs)} | ${row.missing} |`;
}
