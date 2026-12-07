import assert from "node:assert/strict";
import test from "node:test";

import {
  collectWorkspaceBoundaryInputs,
  detectDependencyCycles,
  evaluateWorkspaceBoundaries,
  extractRelativeSpecifiers,
  validateWorkspaceBoundariesSchema,
} from "../../scripts/lib/workspace-package-boundaries.mjs";

const inputs = collectWorkspaceBoundaryInputs();

function withInputs(mutate) {
  const copy = {
    manifest: structuredClone(inputs.manifest),
    srcGraph: structuredClone(inputs.srcGraph),
    rootPackageJson: structuredClone(inputs.rootPackageJson),
    releaseArtifacts: structuredClone(inputs.releaseArtifacts),
    publicSurface: structuredClone(inputs.publicSurface),
    workspacePackagesOnDisk: structuredClone(inputs.workspacePackagesOnDisk),
  };
  mutate(copy);
  return evaluateWorkspaceBoundaries(copy).errors;
}

test("the committed workspace package boundary manifest satisfies its JSON Schema", async () => {
  const errors = await validateWorkspaceBoundariesSchema(inputs.manifest, inputs.schema);
  assert.deepEqual(errors, []);
});

test("the committed repository satisfies all workspace package boundary invariants", () => {
  const { errors, summary } = evaluateWorkspaceBoundaries(inputs);
  assert.deepEqual(errors, []);
  assert.equal(summary.packageCount, 8);
  assert.ok(summary.ownedSrcRootCount >= 100);
  assert.ok(summary.workspaceBoundaryCount >= 1);
});

test("declared allowedWorkspaceDependencies form a strict DAG with zero cycles", () => {
  assert.deepEqual(detectDependencyCycles(inputs.manifest.packages), []);

  const cyclicErrors = withInputs((copy) => {
    const sdk = copy.manifest.packages.find((pkg) => pkg.npmName === "@honua/sdk");
    sdk.allowedWorkspaceDependencies.push("@honua/geometry");
  });
  assert.ok(
    cyclicErrors.some((error) => error.includes("contain a cycle") && error.includes("@honua/sdk")),
    cyclicErrors.join("\n"),
  );
});

test("an unowned top-level src/ directory or file fails the boundary gate", () => {
  const errors = withInputs((copy) => {
    copy.srcGraph.topEntries.push("unowned-feature");
  });
  assert.ok(
    errors.some((error) => error.includes("src/unowned-feature has no owning package")),
    errors.join("\n"),
  );
});

test("claiming the same src/ subtree in two packages fails the boundary gate", () => {
  const errors = withInputs((copy) => {
    const react = copy.manifest.packages.find((pkg) => pkg.npmName === "@honua/react");
    react.ownedSrcRoots.push("geometry");
  });
  assert.ok(
    errors.some((error) => error.includes("src/geometry is claimed by both")),
    errors.join("\n"),
  );
});

test("a new disallowed cross-package import fails the boundary gate", () => {
  const errors = withInputs((copy) => {
    copy.srcGraph.edges.push({
      fromFile: "geometry/ops.ts",
      fromTop: "geometry",
      toModule: "react/hooks.js",
      toTop: "react",
      kind: "value",
    });
  });
  assert.ok(
    errors.some(
      (error) =>
        error.includes("disallowed cross-package value import") &&
        error.includes("@honua/geometry (geometry/ops.ts) -> @honua/react (react/hooks.js)"),
    ),
    errors.join("\n"),
  );
});

test("a resolved knownViolation must be removed from the ratchet list", () => {
  const errors = withInputs((copy) => {
    copy.manifest.knownViolations.push({
      fromPackage: "@honua/geometry",
      toPackage: "@honua/react",
      fromFile: "geometry/ops.ts",
      toModule: "react/hooks.js",
      kind: "type",
      trackingIssue: "#1414",
      remediation: "Synthetic resolved violation used to verify stale debt entries fail closed.",
    });
  });
  assert.ok(
    errors.some((error) => error.includes("stale knownViolation entry") && error.includes("geometry/ops.ts")),
    errors.join("\n"),
  );
});

test("workspace-boundary packages must stay registered in root workspaces and keep aligned dependencies", () => {
  const missingWorkspace = withInputs((copy) => {
    copy.rootPackageJson.workspaces = [];
  });
  assert.ok(
    missingWorkspace.some((error) => error.includes('does not include "packages/geometry"')),
    missingWorkspace.join("\n"),
  );

  const driftedDep = withInputs((copy) => {
    copy.workspacePackagesOnDisk["packages/geometry"].packageJson.dependencies.proj4 = "^1.0.0";
  });
  assert.ok(
    driftedDep.some((error) => error.includes('dependency "proj4"') && error.includes("drifted from root manifest")),
    driftedDep.join("\n"),
  );

  const nonPrivateStaging = withInputs((copy) => {
    copy.workspacePackagesOnDisk["packages/geometry"].packageJson.private = false;
  });
  assert.ok(
    nonPrivateStaging.some((error) => error.includes('must set "private": true')),
    nonPrivateStaging.join("\n"),
  );
});

test("extractRelativeSpecifiers distinguishes value, type-only, re-export, and dynamic imports", () => {
  const source = [
    'import type { GeoJsonFeature } from "../core/types.js";',
    'import { type GeoJsonGeometry } from "../expr/expression.js";',
    'import { geoJsonToGeoServices } from "../core/geoservices-geojson.js";',
    'export type { GeoJsonPoint } from "../expr/expression.js";',
    'export { buffer } from "./ops.js";',
    'const lazy = () => import("../core/lazy.js");',
    'import proj4 from "proj4";',
  ].join("\n");

  const extracted = extractRelativeSpecifiers("geometry/sample.ts", source);
  assert.deepEqual(extracted, [
    { specifier: "../core/types.js", kind: "type" },
    { specifier: "../expr/expression.js", kind: "type" },
    { specifier: "../core/geoservices-geojson.js", kind: "value" },
    { specifier: "../expr/expression.js", kind: "type" },
    { specifier: "./ops.js", kind: "value" },
    { specifier: "../core/lazy.js", kind: "value" },
  ]);
});
