/**
 * The `@honua/app-platform` bytes a consumer installs, for browser lanes that
 * load app-platform subpaths (the root `@honua/sdk-js` tarball does not ship
 * them). The split package is written from the built `dist/` when it is not
 * there yet, then packed and extracted once per worker process.
 *
 * @module
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packAndExtract } from "./packed-sdk-tarball.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const splitPackageDir = path.join(projectRoot, "dist/packages/honua-app-platform");
const splitSdkDir = path.join(projectRoot, "dist/packages/honua-sdk");

let packageRoot;
let sdkPackageRoot;

function writeSplitPackages() {
  const result = spawnSync(process.execPath, ["scripts/prepare-split-packages.mjs"], { cwd: projectRoot, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Writing the split packages failed: ${(result.stderr || result.stdout).trim()}`);
}

function packedAppPlatformRoot() {
  if (!packageRoot) {
    if (!fs.existsSync(path.join(splitPackageDir, "package.json"))) writeSplitPackages();
    packageRoot = packAndExtract(splitPackageDir, "app-platform");
  }
  return packageRoot;
}

function packedSplitSdkRoot() {
  if (!sdkPackageRoot) {
    if (!fs.existsSync(path.join(splitSdkDir, "package.json"))) writeSplitPackages();
    sdkPackageRoot = packAndExtract(splitSdkDir, "honua-sdk");
  }
  return sdkPackageRoot;
}

/** Resolve `/app-platform/<path>` inside the extracted package, or `null` outside it. */
export function resolvePackedAppPlatformPath(requestPath) {
  if (!requestPath.startsWith("/app-platform/")) return null;
  const root = packedAppPlatformRoot();
  const resolved = path.resolve(root, requestPath.slice("/app-platform/".length));
  return resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
}

/** Resolve `/honua-sdk/<path>` inside the extracted `@honua/sdk` peer package, or `null` outside it. */
export function resolvePackedSplitSdkPath(requestPath) {
  if (!requestPath.startsWith("/honua-sdk/")) return null;
  const root = packedSplitSdkRoot();
  const resolved = path.resolve(root, requestPath.slice("/honua-sdk/".length));
  return resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
}
