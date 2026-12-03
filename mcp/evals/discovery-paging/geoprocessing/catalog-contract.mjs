import { readFile } from "node:fs/promises";

async function main() {
  const [keyFile] = process.argv.slice(2);
  if (!keyFile) throw new Error("Supply a private native MCP role key file");
  const { openClient } = await import("../catalog.mjs");
  const client = await openClient("native", (await readFile(keyFile, "utf8")).trim());
  try {
    const uri = "honua://catalog/processes";
    const chunks = [];
    const seen = new Set();
    let cursor;
    do {
      const result = await client.readResource({ uri, ...(cursor && { cursor }) });
      chunks.push(...result.contents.filter(c => c.uri === uri).map(c => c.text));
      cursor = result.nextCursor;
      if (cursor && seen.has(cursor)) throw new Error("Repeated catalog cursor");
      if (cursor) seen.add(cursor);
    } while (cursor);

    const buffer = JSON.parse(chunks.join("")).processes.find(p => p.processId === "analytics.buffer-aggregate-managed");
    const params = Object.fromEntries(buffer.parameters.map(p => [p.name, p.description]));
    const checks = {
      collectionMember: params.input.includes("honua:spatialReference"),
      contractVersion: params.input.includes("honua.feature-crs/v1"),
      knownSrid: ["state", "known", "srid"].every(v => params.input.includes(v)),
      distanceMeaning: /distance/i.test(params.sourceCrs),
      outputInheritance: /output/i.test(params.input),
    };
    console.log(JSON.stringify(checks));
    return Object.values(checks).every(Boolean) ? 0 : 1;
  } finally {
    await client.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error("Catalog check could not run:", error.name);
  process.exitCode = 2;
}
