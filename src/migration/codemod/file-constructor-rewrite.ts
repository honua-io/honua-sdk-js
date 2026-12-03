import type ts from "typescript";
import { buildQueryArgumentRewrite } from "./constructors-query-and-auth.js";
import {
  buildHonuaMapLibreConstructorExpression,
  buildThirdPartyMapConstructorExpression,
  esriLeafletCompatFallbackSymbolForKind,
  formatWebMapMapLibreGapReason,
  handleHonuaMapLibreWebMapNewExpression,
  resolveEsriLeafletForcedCompatFallbackSymbol,
} from "./constructors.js";
import type { CodemodFileContext } from "./file-finalize.js";
import { specForKind } from "./specs.js";
import {
  type CodemodConstructorKind,
  HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
  type MigrationTodoDifficulty,
  type SourceApiImportBinding,
  THIRD_PARTY_MAP_UNSUPPORTED_CONSTRUCTOR_REASON,
} from "./types.js";

export type ManualTodoRecorder = (
  node: ts.Node,
  todo: {
    readonly kind: CodemodConstructorKind;
    readonly reason: string;
    readonly difficulty: MigrationTodoDifficulty;
    readonly commentReason?: string;
  },
) => void;

export class ConstructorCallRewriter {
  readonly #ctx: CodemodFileContext;
  readonly #recordManual: ManualTodoRecorder;

  public constructor(ctx: CodemodFileContext, recordManual: ManualTodoRecorder) {
    this.#ctx = ctx;
    this.#recordManual = recordManual;
  }

  public rewriteWebMapForMapLibre(node: ts.NewExpression): void {
    const webmapOutcome = handleHonuaMapLibreWebMapNewExpression(node, this.#ctx.sourceFile);
    if (webmapOutcome.kind !== "rewrite") {
      this.#recordManual(node, { kind: "web-map", reason: webmapOutcome.reason, difficulty: "complex" });
      return;
    }
    this.#ctx.constructorEdits.push({
      start: node.getStart(this.#ctx.sourceFile),
      end: node.getEnd(),
      text: webmapOutcome.text,
    });
    this.#ctx.requiredHonuaMapLibreSymbols.add("webmapJsonToMapLibreStyle");
    this.#ctx.rewrittenKinds.push("web-map");
    for (const gap of webmapOutcome.manualGaps) {
      this.#recordManual(node, {
        kind: "web-map",
        reason: formatWebMapMapLibreGapReason(gap),
        difficulty: "complex",
      });
    }
  }

  public applySafeRewrite(
    node: ts.NewExpression,
    rewriteTarget: { readonly binding: SourceApiImportBinding; readonly start: number; readonly end: number },
  ): void {
    const importBinding = rewriteTarget.binding;
    if (this.#ctx.target === "honua-compat") {
      const spec = specForKind(importBinding.kind);
      this.#ctx.requiredCompatSymbols.add(spec.compatSymbol);
      this.#ctx.constructorEdits.push({ start: rewriteTarget.start, end: rewriteTarget.end, text: spec.compatSymbol });
      if (importBinding.kind === "query") {
        this.#ctx.constructorEdits.push(...buildQueryArgumentRewrite(node, this.#ctx.sourceFile, this.#ctx.source));
      }
      this.#ctx.rewrittenKinds.push(importBinding.kind);
      return;
    }
    if (this.#ctx.target === "honua-maplibre") {
      this.#applyHonuaMapLibreRewrite(node, importBinding.kind);
      return;
    }
    this.#applyEsriLeafletRewrite(node, rewriteTarget);
  }

  #applyHonuaMapLibreRewrite(node: ts.NewExpression, kind: CodemodConstructorKind): void {
    const replacement = buildHonuaMapLibreConstructorExpression(kind, node, {
      sourceFile: this.#ctx.sourceFile,
      mapLibreNamespaceAlias: this.#ctx.mapLibreNamespaceAlias,
    });
    if (!replacement) {
      this.#recordManual(node, {
        kind,
        reason: HONUA_MAPLIBRE_UNSUPPORTED_CONSTRUCTOR_REASON,
        difficulty: "complex",
      });
      return;
    }
    this.#ctx.constructorEdits.push({
      start: node.getStart(this.#ctx.sourceFile),
      end: node.getEnd(),
      text: replacement.text,
    });
    for (const symbol of replacement.helperSymbols) this.#ctx.requiredHonuaMapLibreSymbols.add(symbol);
    if (replacement.requiresMapLibreImport) this.#ctx.requiresMapLibreImport = true;
    this.#ctx.rewrittenKinds.push(kind);
  }

  #applyEsriLeafletRewrite(
    node: ts.NewExpression,
    rewriteTarget: { readonly binding: SourceApiImportBinding; readonly start: number; readonly end: number },
  ): void {
    const kind = rewriteTarget.binding.kind;
    const forcedFallback = resolveEsriLeafletForcedCompatFallbackSymbol(kind, node, {
      sourceFile: this.#ctx.sourceFile,
      usageIndex: this.#ctx.identifierMemberUsage,
    });
    if (forcedFallback) {
      this.#replaceWithCompatSymbol(kind, rewriteTarget, forcedFallback);
      return;
    }
    const replacement = buildThirdPartyMapConstructorExpression(kind, node, {
      sourceFile: this.#ctx.sourceFile,
      namespaceAlias: this.#ctx.esriLeafletNamespaceAlias,
    });
    if (replacement) {
      this.#ctx.constructorEdits.push({
        start: node.getStart(this.#ctx.sourceFile),
        end: node.getEnd(),
        text: replacement,
      });
      this.#ctx.rewrittenKinds.push(kind);
      this.#ctx.requiresEsriLeafletImport = true;
      return;
    }
    const fallbackSymbol = esriLeafletCompatFallbackSymbolForKind(kind);
    if (fallbackSymbol) {
      this.#replaceWithCompatSymbol(kind, rewriteTarget, fallbackSymbol);
      return;
    }
    this.#recordManual(node, {
      kind,
      reason: THIRD_PARTY_MAP_UNSUPPORTED_CONSTRUCTOR_REASON,
      difficulty: "complex",
    });
  }

  #replaceWithCompatSymbol(
    kind: SourceApiImportBinding["kind"],
    rewriteTarget: { readonly start: number; readonly end: number },
    compatSymbol: string,
  ): void {
    this.#ctx.requiredCompatSymbols.add(compatSymbol);
    this.#ctx.constructorEdits.push({ start: rewriteTarget.start, end: rewriteTarget.end, text: compatSymbol });
    this.#ctx.rewrittenKinds.push(kind);
  }
}
