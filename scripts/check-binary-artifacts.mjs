#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FORBIDDEN_PATH_PATTERNS = [
  /\.wasm(?:\.(?:br|gz))?$/i,
  /\.duckdb_extension(?:\.(?:br|gz))?$/i,
  /\.(?:class|dll|dylib|exe|jar|node|o|obj|pyc|pyo)$/i,
  /\.(?:a|lib)$/i,
  /\.so(?:\.\d+)*$/i,
];

const EXECUTABLE_MAGICS = [
  { name: "WebAssembly", bytes: [0x00, 0x61, 0x73, 0x6d] },
  { name: "ELF", bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: "PE/COFF", bytes: [0x4d, 0x5a] },
  { name: "Java class", bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { name: "Mach-O", bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { name: "Mach-O", bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { name: "Mach-O 64-bit", bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { name: "Mach-O 64-bit", bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { name: "Mach-O universal", bytes: [0xbe, 0xba, 0xfe, 0xca] },
  { name: "Unix archive", bytes: [0x21, 0x3c, 0x61, 0x72, 0x63, 0x68, 0x3e, 0x0a] },
];

function forbiddenBinaryArtifactReason(file, prefix = new Uint8Array()) {
  const normalized = file.replaceAll("\\", "/");
  if (FORBIDDEN_PATH_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "filename has a generated executable extension";
  }
  for (const magic of EXECUTABLE_MAGICS) {
    if (prefix.byteLength >= magic.bytes.length && magic.bytes.every((b, idx) => prefix[idx] === b)) {
      return `content has ${magic.name} executable magic`;
    }
  }
  return undefined;
}

function readPrefix(file, maxBytes = 8) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const len = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, len);
  } finally {
    fs.closeSync(fd);
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const trackedOutput = execFileSync("git", ["-c", "core.quotepath=false", "ls-files", "--cached", "-z"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
const trackedFiles = trackedOutput.split("\0").filter(Boolean);
const violations = [];

for (const file of trackedFiles) {
  const absolute = path.resolve(root, file);
  if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
    violations.push({ file, reason: "path escapes the inspected root" });
    continue;
  }
  const pathReason = forbiddenBinaryArtifactReason(file);
  if (pathReason) {
    violations.push({ file, reason: pathReason });
    continue;
  }
  let stat;
  try {
    stat = fs.lstatSync(absolute);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
    throw error;
  }
  if (!stat.isFile()) continue;
  const contentReason = forbiddenBinaryArtifactReason(file, readPrefix(absolute));
  if (contentReason) violations.push({ file, reason: contentReason });
}

if (violations.length > 0) {
  process.stderr.write("Binary artifact policy FAILED:\n");
  for (const violation of violations) {
    process.stderr.write(`  - ${violation.file}: ${violation.reason}\n`);
  }
  process.stderr.write(
    "\nGenerated executables must be acquired from an authoritative pinned source, verified by digest, and cached outside Git.\n",
  );
  process.exit(1);
}

process.stdout.write(`binaryArtifactPolicy=ok trackedFiles=${trackedFiles.length}\n`);
