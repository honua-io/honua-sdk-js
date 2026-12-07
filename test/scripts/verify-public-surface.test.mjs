import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { verifyStableBundleBudgets } from "../../scripts/lib/public-surface.mjs";
import { verifyBuiltEntrypoints } from "../../scripts/lib/verify-built-entrypoints.mjs";

const entrypoints = [{ subpath: "." }, { subpath: "./honua" }];

function fixtureRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "honua-public-surface-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("fails each supported entrypoint when run before build artifacts exist", async (t) => {
  const projectRoot = fixtureRoot(t);
  const result = await verifyBuiltEntrypoints({
    entrypoints,
    packageJson: {
      exports: {
        ".": { default: "./dist/index.mjs" },
        "./honua": { default: "./dist/honua.mjs" },
      },
    },
    projectRoot,
    rootRuntimeExportCeiling: 10,
  });

  assert.equal(result.importCount, 0);
  assert.deepEqual(result.failures, [
    ". built-entrypoint target is missing: ./dist/index.mjs",
    "./honua built-entrypoint target is missing: ./dist/honua.mjs",
  ]);
});

test("reports a mistyped target while still importing valid sibling entrypoints", async (t) => {
  const projectRoot = fixtureRoot(t);
  fs.mkdirSync(path.join(projectRoot, "dist"), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, "dist", "index.mjs"), "export const ready = true;\n");

  const result = await verifyBuiltEntrypoints({
    entrypoints,
    packageJson: {
      exports: {
        ".": { default: "./dist/index.mjs" },
        "./honua": { default: "./dist/mistyped.mjs" },
      },
    },
    projectRoot,
    rootRuntimeExportCeiling: 10,
  });

  assert.equal(result.importCount, 1);
  assert.deepEqual(result.failures, [
    "./honua built-entrypoint target is missing: ./dist/mistyped.mjs",
  ]);
});

test("imports a Node-only conditional entrypoint without a browser default", async (t) => {
  const projectRoot = fixtureRoot(t);
  fs.writeFileSync(path.join(projectRoot, "native.mjs"), "export const native = true;\n");
  const result = await verifyBuiltEntrypoints({
    entrypoints: [{ subpath: "./geoparquet/node" }],
    packageJson: { exports: { "./geoparquet/node": { node: "./native.mjs" } } },
    projectRoot,
    rootRuntimeExportCeiling: 10,
  });
  assert.equal(result.importCount, 1);
  assert.deepEqual(result.failures, []);
});

const STABLE_BUDGET_FIXTURE = {
  stableEntrypoints: [
    { subpath: "." },
    { subpath: "./browser" },
    { subpath: "./grpc-web" },
    { subpath: "./cli" },
    { subpath: "./node-only" },
  ],
  packageJson: {
    exports: {
      ".": { default: "./dist/src/index.js" },
      "./browser": { default: "./dist/browser/honua-sdk.esm.js" },
      "./grpc-web": { default: "./dist/src/grpc-web.js" },
      "./cli": { default: "./dist/src/cli/main.js" },
      "./node-only": { node: "./dist/src/node-only.js" },
    },
  },
};

test("accepts complete browser-targeted stable ceilings and skips Node-only subpaths", () => {
  const budgets = {
    ".": { min: 100, gzip: 40 },
    "browser-iife": { min: 100, gzip: 40 },
    "browser-esm": { min: 100, gzip: 40 },
    "/grpc-web": { min: 100, gzip: 40 },
  };
  assert.deepEqual(verifyStableBundleBudgets({ ...STABLE_BUDGET_FIXTURE, budgets }), []);
});

test("flags missing or non-positive bundle ceilings on browser-targeted stable entrypoints", () => {
  const budgets = {
    ".": { min: 100, gzip: 40 },
    "browser-iife": { min: 100, gzip: 40 },
    "browser-esm": { min: 0, gzip: 40 },
  };
  assert.deepEqual(verifyStableBundleBudgets({ ...STABLE_BUDGET_FIXTURE, budgets }), [
    'stable entrypoint ./browser is missing a valid bundle-budgets.json ceiling for "browser-esm"',
    'stable entrypoint ./grpc-web is missing a valid bundle-budgets.json ceiling for "/grpc-web"',
  ]);
});
