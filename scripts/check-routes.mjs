import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createRouteCheck, findAddresses, readRoutes } from "./lib/server-routes.mjs";

const [serverCheckout] = process.argv.slice(2);
if (!serverCheckout) {
  console.error("Usage: node scripts/check-routes.mjs <checkout of honua-server>");
  process.exit(2);
}

const filesIn = (directory, pattern) =>
  readdirSync(directory, { recursive: true })
    .filter((name) => pattern.test(name))
    .map((name) => join(directory, name));

const registry = filesIn(join(serverCheckout, "src/Honua.Server"), /^(?:Endpoint|Operation)Registry[^/]*\.cs$/);
const routes = registry.flatMap((path) => readRoutes(readFileSync(path, "utf8")));
if (!routes.length) throw new Error(`No routes found in ${serverCheckout}`);

const isOnServer = createRouteCheck(routes);
const addresses = ["sdk", "ui"]
  .flatMap((name) => filesIn(`packages/${name}/src`, /\.tsx?$/))
  .flatMap((path) =>
    findAddresses(path, readFileSync(path, "utf8")).map((found) => ({ ...found, path: relative(".", path) })),
  );

let missing = 0;
for (const { address, path, line } of addresses) {
  const isKnown = isOnServer(address);
  if (!isKnown) missing += 1;
  console.log(`${isKnown ? "[on the server]    " : "[NOT ON THE SERVER]"} ${address}  ${path}:${line}`);
}
console.log(`${addresses.length} addresses compared with ${routes.length} routes, ${missing} not on the server.`);
process.exitCode = missing ? 1 : 0;
