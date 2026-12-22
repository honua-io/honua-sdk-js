import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");
const cwd = mkdtempSync(join(tmpdir(), "honua-installed-"));
const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));
const dependencies = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;

function install(name, peers = []) {
  const dir = join(root, "packages", name);
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", cwd], { cwd: dir, encoding: "utf8" }),
  );
  const versions = peers.map((peer) => `${peer}@${dependencies[`node_modules/${peer}`].version}`);
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", join(cwd, packed.filename), ...versions],
    { cwd, stdio: "inherit" },
  );
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  return Object.keys(pkg.exports).map((key) => pkg.name + key.slice(1));
}

function testConsumer(subpaths, source) {
  const imports = subpaths.map((path) => `await import("${path}");`).join("\n");
  writeFileSync(join(cwd, "consumer.mts"), `${source}\n${imports}\n`);
  execFileSync(
    process.execPath,
    [tsc, "--strict", "--target", "esnext", "--module", "NodeNext", "--skipLibCheck", "false", "consumer.mts"],
    { cwd, stdio: "inherit" },
  );
  execFileSync(process.execPath, ["consumer.mjs"], { cwd, stdio: "inherit" });
}

const sdk = `
import { createHonua, filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
const honua = createHonua({baseUrl:"https://demo.honua.io",fetch:async (url)=>{
  const target=new URL(String(url));
  if(target.pathname!=="/rest/services/maui-parcels/FeatureServer/0/query")throw Error(target.pathname);
  if(!target.searchParams.get("where")?.includes("assessed_value"))throw Error("missing filter");
  return Response.json({features:[{attributes:{OBJECTID:1}}]});
}});
try{
  const source=honua.layer("maui-parcels",0);
  const result=await queryAll(source,{filter:filter.gte("assessed_value",500_000),limit:200});
  if(result.features[0]?.id!==1)throw Error("invalid feature");
}finally{
  await honua.dispose();
}`;

const ui = `
// The test runner supplies the DOM. All SDK and UI imports resolve inside the isolated npm consumer.
const jsdomUrl:string="${import.meta.resolve("jsdom")}";
const {JSDOM}=await import(jsdomUrl);
const {window:dom}=new JSDOM("",{url:"https://app.test/",pretendToBeVisual:true});
for(const key of ["window","document","HTMLElement","customElements","CustomEvent","EventTarget","Event","Node","Element","location","history","requestAnimationFrame","cancelAnimationFrame"]){
  Object.defineProperty(globalThis,key,{value:dom[key],configurable:true});
}
await import("@honua/ui");
const container=document.createElement("honua-exploration") as import("@honua/ui").HonuaExplorationElement;
container.setAttribute("endpoint","https://demo.honua.io");
container.setAttribute("source","maui-parcels/0");
globalThis.fetch=async url=>{
  const {pathname}=new URL(String(url));
  if(pathname==="/rest/services/maui-parcels/FeatureServer/0")return Response.json({capabilities:"Query"});
  if(pathname.endsWith("/FeatureServer/0/query"))return Response.json({features:[{attributes:{OBJECTID:9}}]});
  throw Error(pathname);
};
document.body.append(container);
for(let i=0;i<100 && !container.context.getSnapshot().features.length;i++)await new Promise(resolve=>setTimeout(resolve,20));
const snapshot=container.context.getSnapshot();
if(snapshot.sourceId!=="maui-parcels:0" || snapshot.features[0]?.id!==9)throw Error("Failed to hydrate installed exploration: "+snapshot.error);
container.remove();
dom.close();
`;

try {
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  testConsumer(install("sdk"), sdk);
  testConsumer(install("ui", ["react", "react-dom", "@types/react", "@types/react-dom"]), ui);
  console.log("Installed SDK and UI passed strict type, subpath import and quickstart checks.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
