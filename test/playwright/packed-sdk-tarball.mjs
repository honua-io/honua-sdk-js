/**
 * The `@honua/sdk-js` bytes a consumer installs, for browser lanes that must not
 * read the repository's own `dist/` tree.
 *
 * `npm pack` runs against the already-built checkout (the root `files` list
 * decides what ships), and the tarball is extracted into a throwaway directory.
 * Browser lanes then serve `/sdk/<path>` from that extraction only, so a module
 * the package forgot to ship is a 404 in the page rather than a silent read of
 * an unpublished file.
 *
 * Packing is memoized per worker process: several specs share one tarball, and
 * the extraction is removed when the process exits.
 *
 * @module
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let packedSdk;

function npmPackRoot(packTempDir, sourceDir = projectRoot) {
  const result = spawnSync(
    "npm",
    ["pack", sourceDir, "--prefix", packTempDir, "--pack-destination", packTempDir, "--ignore-scripts", "--silent"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new Error(`npm pack of the SDK failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
  const name = (result.stdout ?? "").trim().split(/\r?\n/).filter(Boolean).pop();
  if (!name) throw new Error("npm pack of the SDK produced no tarball name");
  return path.join(packTempDir, name);
}

function extractTarball(tarball, destination) {
  const result = spawnSync("tar", ["-xzf", tarball, "-C", destination], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Extracting the packed SDK failed: ${(result.stderr ?? "").trim()}`);
  return path.join(destination, "package");
}

function packSdk() {
  if (!fs.existsSync(path.join(projectRoot, "dist/src/scene-workspace/index.js"))) {
    throw new Error("The SDK is not built: run `npm run build` before the packed-SDK browser lanes.");
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "honua-packed-sdk-browser-"));
  process.once("exit", () => fs.rmSync(workDir, { recursive: true, force: true }));
  const tarball = npmPackRoot(workDir);
  const packageRoot = extractTarball(tarball, workDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  return {
    packageRoot,
    identity: { name: manifest.name, version: manifest.version, tarball: path.basename(tarball) },
  };
}

/** The extracted packed SDK, packing it on first use. */
export function packedSdkPackage() {
  packedSdk ??= packSdk();
  return packedSdk;
}

/**
 * Resolve `/sdk/<path>` to a file inside the extracted package, or `null` when
 * the request is not for the packed SDK or escapes the package root.
 */
export function resolvePackedSdkPath(requestPath) {
  if (!requestPath.startsWith("/sdk/")) return null;
  const { packageRoot } = packedSdkPackage();
  const resolved = path.resolve(packageRoot, requestPath.slice("/sdk/".length));
  return resolved.startsWith(`${packageRoot}${path.sep}`) ? resolved : null;
}

/**
 * `npm pack` an already-prepared package directory (for example a split
 * package under `dist/packages/`) and extract it into a throwaway directory
 * removed when the process exits. Returns the extracted package root.
 */
export function packAndExtract(sourceDir, label) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `honua-packed-${label}-`));
  process.once("exit", () => fs.rmSync(workDir, { recursive: true, force: true }));
  return extractTarball(npmPackRoot(workDir, sourceDir), workDir);
}
