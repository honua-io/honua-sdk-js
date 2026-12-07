#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BOUNDARIES_MANIFEST_PATH,
  collectWorkspaceBoundaryInputs,
  evaluateWorkspaceBoundaries,
  validateWorkspaceBoundariesSchema,
} from "./lib/workspace-package-boundaries.mjs";

async function main() {
  const inputs = collectWorkspaceBoundaryInputs();
  const schemaErrors = await validateWorkspaceBoundariesSchema(inputs.manifest, inputs.schema);
  const { errors, summary } =
    schemaErrors.length > 0 ? { errors: [], summary: null } : evaluateWorkspaceBoundaries(inputs);
  const allErrors = [...schemaErrors, ...errors];

  if (allErrors.length > 0) {
    process.stderr.write(`Workspace package boundary verification FAILED (${BOUNDARIES_MANIFEST_PATH}):\n`);
    for (const error of allErrors) {
      process.stderr.write(`  - ${error}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `workspaceBoundaries=ok packages=${summary.packageCount} ownedSrcRoots=${summary.ownedSrcRootCount} ` +
      `sourceFiles=${summary.sourceFileCount} crossPackageEdges=${summary.crossPackageEdgeCount} ` +
      `knownViolations=${summary.knownViolationCount} workspaceBoundaries=${summary.workspaceBoundaryCount}\n`,
  );
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
}
