import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const PACKAGE = resolve(import.meta.dirname, "..");
const MAP = resolve(PACKAGE, "src/elements/map.ts");
const FIRST = resolve(PACKAGE, "src/first.ts");

function compilerOptions(): ts.CompilerOptions {
  const path = resolve(PACKAGE, "tsconfig.json");
  const { config } = ts.readConfigFile(path, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, PACKAGE, undefined, path);
  return { ...options, composite: false, incremental: false, emitDeclarationOnly: true };
}

/** The declarations of the map when the compiler meets one shape before all others, as an incremental build can. */
function declareMapAfter(shape: string): string {
  const options = compilerOptions();
  const host = ts.createCompilerHost(options);
  const { fileExists, getSourceFile } = host;
  const first = `import type { ${shape} } from "geojson";\nexport type First = ${shape};\n`;
  host.fileExists = (file) => file === FIRST || fileExists.call(host, file);
  host.getSourceFile = (file, ...rest) =>
    file === FIRST
      ? ts.createSourceFile(file, first, ts.ScriptTarget.ESNext, true)
      : getSourceFile.call(host, file, ...rest);
  const program = ts.createProgram({ rootNames: [FIRST, MAP], options, host });
  const alias = program.getSourceFile(FIRST)!.statements[1];
  program.getTypeChecker().getTypeAtLocation(alias);
  let declarations = "";
  const keep = (_file: string, text: string) => {
    declarations = text;
  };
  program.emit(program.getSourceFile(MAP), keep, undefined, true);
  return declarations;
}

/** Two compilations take as long as the computer needs. */
const NO_LIMIT = 0;

it(
  "declares the map element the same way in whatever order the compiler reads the shapes",
  () => {
    const declarations = declareMapAfter("LineString");
    expect(declarations).toContain("HonuaMapElement");
    expect(declarations).toBe(declareMapAfter("Polygon"));
  },
  NO_LIMIT,
);
