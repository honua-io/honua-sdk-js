import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_INDEX, importsIn } from "./lib/agent-index.mjs";
import { SKILLS_COMMAND } from "./lib/skills-command.mjs";
import { prepareConsumer } from "./prepare-consumer.mjs";

const root = resolve(import.meta.dirname, "..");
const cwd = mkdtempSync(join(tmpdir(), "honua-installed-"));
const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));

function install(workspaces, peers = []) {
  prepareConsumer(cwd, workspaces, peers);
  execFileSync("npm", ["ci", "--ignore-scripts", "--offline"], { cwd, stdio: "inherit" });
  const dir = join(root, "packages", workspaces.at(-1));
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

function testSkillsCommand() {
  const [runner, ...args] = SKILLS_COMMAND.split(" ");
  const env = { ...process.env, npm_config_offline: "true" };
  const listed = execFileSync(runner, [...args, "list"], { cwd, encoding: "utf8", env });
  for (const entry of readdirSync(join(root, "skills"), { withFileTypes: true })) {
    if (entry.isDirectory() && !listed.includes(entry.name)) throw new Error(`Installed SDK omits skill ${entry.name}`);
  }
}

/** Both packages carry the index, and every import in it exists in the packed packages. */
function testAgentIndex() {
  const [index, other] = ["sdk", "ui"].map((name) =>
    readFileSync(join(cwd, "node_modules/@honua", name, AGENT_INDEX), "utf8"),
  );
  if (index !== other) throw new Error(`The installed packages have different versions of ${AGENT_INDEX}`);
  writeFileSync(join(cwd, "agent-index.mts"), importsIn(index));
  execFileSync(
    process.execPath,
    [tsc, "--noEmit", "--strict", "--target", "esnext", "--module", "NodeNext", "--skipLibCheck", "agent-index.mts"],
    { cwd, stdio: "inherit" },
  );
}

const sdk = `
import { type MatchingExtent, createHonua, filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
const honua = createHonua({baseUrl:"https://demo.honua.io",fetch:async (url)=>{
  const target=new URL(String(url));
  if(target.pathname!=="/rest/services/maui-parcels/FeatureServer/0/query")throw Error(target.pathname);
  const {f,where,outSR,returnGeometry}=Object.fromEntries(target.searchParams);
  if(f!=="geojson"||outSR!=="4326"||where!=='"assessed_value" >= 500000')throw Error("wrong request: "+target.search);
  const geometry=returnGeometry==="false"?null:{type:"Point",coordinates:[-156.5,20.8]};
  return Response.json({type:"FeatureCollection",exceededTransferLimit:false,features:[{type:"Feature",id:1,geometry,properties:{OBJECTID:1}}]});
}});
try{
  const source=honua.layer("maui-parcels",0);
  const where=filter.gte("assessed_value",500_000);
  const page=await source.query({filter:where,includeGeometry:false});
  const omitted:(typeof page.features)[number]["geometry"]=null;
  if(page.features[0]?.geometry!==omitted)throw Error("expected omitted geometry");
  const result=await queryAll(source,{filter:where,limit:200});
  const place:(typeof result.features)[number]["geometry"]=result.features[0]?.geometry??null;
  if(result.features[0]?.id!==1||place?.type!=="Point")throw Error("invalid feature");
  const isRead=(area:MatchingExtent|null)=>area?.isComputedByClient===true;
  if(isRead([0,0,1,1]))throw Error("invalid extent");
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
  const {pathname,searchParams}=new URL(String(url));
  const layer="/rest/services/maui-parcels/FeatureServer/0";
  const format=searchParams.get("f");
  if(pathname===layer&&format==="json")return Response.json({capabilities:"Query",objectIdField:"FID"});
  if(pathname!==layer+"/query")throw Error(pathname);
  if(searchParams.get("returnCountOnly")==="true"&&format==="json")return Response.json({count:1});
  if(format!=="geojson")throw Error("wrong format: "+url);
  const geometry={type:"Point",coordinates:[-156.5,20.8]};
  return Response.json({type:"FeatureCollection",features:[{type:"Feature",id:9,geometry,properties:{FID:9}}]});
};
document.body.append(container);
for(let i=0;i<100 && !container.context.getSnapshot().features.length;i++)await new Promise(resolve=>setTimeout(resolve,20));
const snapshot=container.context.getSnapshot();
const isDrawable=snapshot.features[0]?.geometry?.type==="Point";
if(snapshot.sourceId!=="maui-parcels:0" || snapshot.features[0]?.id!==9 || !isDrawable)throw Error("Failed to hydrate installed exploration: "+snapshot.error);
container.remove();
dom.close();
`;

try {
  testConsumer(install(["sdk"]), sdk);
  testSkillsCommand();
  testConsumer(install(["sdk", "ui"], ["react", "react-dom", "@types/react", "@types/react-dom"]), ui);
  testAgentIndex();
  console.log(
    "Installed SDK and UI passed strict type, subpath import, quickstart, skills command and agent index checks.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
