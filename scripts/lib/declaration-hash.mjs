import { createHash } from "node:crypto";

/** Identifies the public type of an export. A release changes the version that a type names, and not the type. */
export function declarationHash(declarations, version) {
  const text = declarations.join("\n").replaceAll(JSON.stringify(version), '"<version>"');
  return createHash("sha256").update(text).digest("hex");
}
