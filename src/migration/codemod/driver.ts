import fs from "node:fs";
import path from "node:path";
import { type CodemodFileTransformOutput, codemodFile } from "./file-runner.js";
import { buildLocalServiceReExportIndex } from "./imports-collect.js";
import { createEmptyByKindMetrics } from "./specs.js";
import {
  type ClientMigrationCodemodOptions,
  type ClientMigrationCodemodResult,
  type CodemodConstructorKind,
  type CodemodFileError,
  type CodemodFileResult,
  type CodemodMetrics,
  type CodemodTarget,
  DEFAULT_COMPAT_IMPORT_PATH,
  type MigrationTodo,
  SKIP_DIRS,
  SOURCE_EXTENSIONS,
  compareFileErrors,
  compareTodos,
} from "./types.js";

export type { CodemodFileTransformOutput } from "./file-runner.js";

export function runClientMigrationCodemod(options: ClientMigrationCodemodOptions): ClientMigrationCodemodResult {
  return new WorkspaceCodemodRunner(options).run();
}

class WorkspaceCodemodRunner {
  readonly #rootDir: string;
  readonly #compatImportPath: string;
  readonly #annotateTodos: boolean;
  readonly #target: CodemodTarget;
  readonly #writeChanges: boolean;
  readonly #metrics: CodemodMetrics = {
    totalCodemodScopedCallSites: 0,
    autoMigratedCallSites: 0,
    manualCallSites: 0,
    seamCallSites: 0,
    byKind: createEmptyByKindMetrics(),
  };
  readonly #fileResults: CodemodFileResult[] = [];
  readonly #manualTodos: MigrationTodo[] = [];
  readonly #errors: CodemodFileError[] = [];

  public constructor(options: ClientMigrationCodemodOptions) {
    this.#rootDir = path.resolve(options.rootDir);
    this.#compatImportPath = options.compatImportPath ?? DEFAULT_COMPAT_IMPORT_PATH;
    this.#annotateTodos = options.annotateTodos ?? false;
    this.#target = options.target ?? "honua-compat";
    this.#writeChanges = Boolean(options.write);
  }

  public run(): ClientMigrationCodemodResult {
    const files = collectSourceFiles(this.#rootDir);
    const sourceFilesSet = new Set(files.map((file) => path.resolve(file)));
    const localArcGisReExports = buildLocalServiceReExportIndex(files, sourceFilesSet);

    for (const file of files) {
      this.#processFile(file, localArcGisReExports, sourceFilesSet);
    }

    return {
      rootDir: this.#rootDir,
      target: this.#target,
      filesScanned: files.length,
      filesChanged: this.#fileResults.filter(hasFileChanges).length,
      metrics: this.#metrics,
      fileResults: this.#fileResults.sort((a, b) => a.file.localeCompare(b.file)),
      manualTodos: this.#manualTodos.sort(compareTodos),
      errors: this.#errors.length > 0 ? this.#errors.sort(compareFileErrors) : undefined,
    };
  }

  #processFile(
    file: string,
    localArcGisReExports: ReadonlyMap<string, Readonly<Record<string, CodemodConstructorKind>>>,
    sourceFilesSet: ReadonlySet<string>,
  ): void {
    let source: string;
    try {
      source = fs.readFileSync(file, "utf8");
    } catch (error) {
      this.#errors.push({ file, stage: "read", message: error instanceof Error ? error.message : String(error) });
      return;
    }

    let fileResult: CodemodFileTransformOutput;
    try {
      fileResult = codemodFile({
        file,
        source,
        compatImportPath: this.#compatImportPath,
        annotateTodos: this.#annotateTodos,
        target: this.#target,
        localArcGisReExports,
        sourceFilesSet,
      });
    } catch (error) {
      this.#errors.push({ file, stage: "transform", message: error instanceof Error ? error.message : String(error) });
      return;
    }

    this.#accumulateMetrics(fileResult);
    const recorded = this.#recordFileResult(file, fileResult);
    if (recorded) this.#fileResults.push(recorded);
  }

  #accumulateMetrics(fileResult: CodemodFileTransformOutput): void {
    for (const kind of fileResult.rewrittenKinds) {
      this.#metrics.byKind[kind].autoMigrated += 1;
      this.#metrics.byKind[kind].total += 1;
      this.#metrics.autoMigratedCallSites += 1;
      this.#metrics.totalCodemodScopedCallSites += 1;
    }
    for (const todo of fileResult.manualTodos) {
      this.#metrics.byKind[todo.kind].manual += 1;
      this.#metrics.byKind[todo.kind].total += 1;
      this.#metrics.manualCallSites += 1;
      this.#metrics.totalCodemodScopedCallSites += 1;
    }
    this.#metrics.seamCallSites += fileResult.seamCallSites;
    this.#manualTodos.push(...fileResult.manualTodos);
  }

  #recordFileResult(file: string, fileResult: CodemodFileTransformOutput): CodemodFileResult | undefined {
    if (hasFileChanges(fileResult)) {
      if (this.#writeChanges && !this.#tryWriteFile(file, fileResult.nextSource)) return undefined;
      return {
        file,
        rewrittenImports: fileResult.rewrittenImports,
        rewrittenConstructors: fileResult.rewrittenConstructors,
        rewrittenDynamicImports: fileResult.rewrittenDynamicImports,
        rewrittenEventNames: fileResult.rewrittenEventNames,
        addedCompatImport: fileResult.addedCompatImport,
        removedArcGisImports: fileResult.removedArcGisImports,
        annotatedTodoComments: fileResult.annotatedTodoComments,
        seamCallSites: fileResult.seamCallSites,
        manualTodos: fileResult.manualTodos,
      };
    }
    if (fileResult.manualTodos.length === 0) return undefined;
    return {
      file,
      rewrittenImports: 0,
      rewrittenConstructors: 0,
      rewrittenDynamicImports: 0,
      rewrittenEventNames: 0,
      addedCompatImport: false,
      removedArcGisImports: 0,
      annotatedTodoComments: 0,
      seamCallSites: fileResult.seamCallSites,
      manualTodos: fileResult.manualTodos,
    };
  }

  #tryWriteFile(file: string, nextSource: string): boolean {
    try {
      fs.writeFileSync(file, nextSource, "utf8");
      return true;
    } catch (error) {
      this.#errors.push({ file, stage: "write", message: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }
}

function hasFileChanges(item: {
  readonly rewrittenImports: number;
  readonly rewrittenConstructors: number;
  readonly rewrittenDynamicImports: number;
  readonly rewrittenEventNames: number;
  readonly addedCompatImport: boolean;
  readonly removedArcGisImports: number;
  readonly annotatedTodoComments: number;
}): boolean {
  return (
    item.rewrittenConstructors > 0 ||
    item.rewrittenImports > 0 ||
    item.rewrittenDynamicImports > 0 ||
    item.rewrittenEventNames > 0 ||
    item.addedCompatImport ||
    item.removedArcGisImports > 0 ||
    item.annotatedTodoComments > 0
  );
}

function collectSourceFiles(rootDir: string): string[] {
  const queue = [rootDir];
  const result: string[] = [];
  while (queue.length > 0) {
    const current = queue.pop()!;
    const { subdirectories, files } = readDirectoryEntries(current);
    queue.push(...subdirectories);
    result.push(...files);
  }
  return result;
}

function readDirectoryEntries(dir: string): { readonly subdirectories: string[]; readonly files: string[] } {
  const subdirectories: string[] = [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
      subdirectories.push(fullPath);
    } else if (!entry.isDirectory() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return { subdirectories, files };
}
