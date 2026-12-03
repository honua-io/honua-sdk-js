import type { HonuaClient } from "@honua/sdk-js";

type Catalog = Awaited<ReturnType<HonuaClient["listServices"]>>;
type Service = NonNullable<Catalog["services"]>[number];

const MAX_CATALOG_FOLDERS = 200;

function qualifiedName(folder: string, name: string): string {
  return !folder || name.startsWith(`${folder}/`) ? name : `${folder}/${name}`;
}

export async function discoverCatalogServices(
  client: HonuaClient,
  types: string[],
  maxServices = Number.POSITIVE_INFINITY,
) {
  const services = new Map<string, Service>();
  const folders = new Set<string>();
  const warnings: string[] = [];
  let truncated = false;

  function collect(catalog: Catalog, folder: string) {
    if (!Array.isArray(catalog?.services) && !Array.isArray(catalog?.folders)) {
      throw new Error("Expected a services or folders array in the GeoServices directory.");
    }
    for (const service of catalog.services ?? []) {
      if (!types.includes(service.type)) continue;
      const name = qualifiedName(folder, service.name);
      const key = `${name}/${service.type}`;
      if (services.has(key)) continue;
      if (services.size === maxServices) {
        truncated = true;
        break;
      }
      services.set(key, { name, type: service.type });
    }
    for (const entry of catalog.folders ?? []) {
      if (entry === folder || folder.startsWith(`${entry}/`)) continue;
      if (entry.split("/").some((part) => !part || part === "." || part === "..")) {
        warnings.push(`Invalid catalog folder in ${folder || "root directory"}`);
        continue;
      }
      folders.add(qualifiedName(folder, entry));
    }
  }

  collect(await client.listServices(), "");
  let visited = 0;
  // Set iteration includes directories added during traversal, with each visited once.
  for (const folder of folders) {
    if (services.size === maxServices) {
      truncated = true;
      break;
    }
    if (visited === MAX_CATALOG_FOLDERS) {
      warnings.push(`Discovery stopped after ${MAX_CATALOG_FOLDERS} catalog folders`);
      break;
    }
    visited++;
    const path = folder.split("/").map(encodeURIComponent).join("/");
    try {
      collect(await client.requestJson<Catalog>("GET", `/rest/services/${path}?f=json`), folder);
    } catch {
      warnings.push(`Unreadable catalog folder: ${folder}`);
    }
  }
  if (truncated) warnings.push(`Discovery stopped at maxServices=${maxServices}`);
  return { services: [...services.values()], warnings };
}
