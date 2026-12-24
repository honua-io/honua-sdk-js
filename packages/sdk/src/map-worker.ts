const WORKER_FILE = "maplibre-gl/dist/maplibre-gl-worker.mjs";

/**
 * Where the browser finds the worker of the map library, from the address that this module takes for it. A bundler
 * writes the right one for production. A development server leaves one below the folder of this package, but serves
 * the file where the map library is installed.
 */
export function workerAddress(assumed: string): string {
  const [path, rest = ""] = assumed.split(/(?=[?#])/, 2);
  const [modules] = path.split(/(?<=\/node_modules\/)/, 1);
  return path.endsWith(`/${WORKER_FILE}`) && modules !== path ? modules + WORKER_FILE + rest : assumed;
}
