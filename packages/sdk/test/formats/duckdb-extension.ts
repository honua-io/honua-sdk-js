import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

/** The Parquet reader that this release of the SQL engine downloads when it first needs it. */
const PARQUET = {
  path: "v1.4.3/wasm_eh/parquet.duckdb_extension.wasm",
  sha256: "22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55",
};
const DIRECTORY = join(import.meta.dirname, "../../../../node_modules/.cache/duckdb-extensions");

const isPinned = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") === PARQUET.sha256;

async function download(url: string, attempts = 4): Promise<Uint8Array> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  } catch (cause) {
    if (attempts === 1) throw new Error("The Parquet extension could not be downloaded", { cause });
    await setTimeout(2_000);
    return download(url, attempts - 1);
  }
}

/** Keep the pinned extension on this machine, and return the directory to serve it from. */
export async function prepareExtensions(): Promise<string> {
  const file = join(DIRECTORY, PARQUET.path);
  const cached = await readFile(file).catch(() => null);
  if (cached && isPinned(cached)) return DIRECTORY;
  const bytes = await download(`https://extensions.duckdb.org/${PARQUET.path}`);
  if (!isPinned(bytes)) throw new Error("The downloaded Parquet extension is not the pinned one");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return DIRECTORY;
}
