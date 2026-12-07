export interface PublicSurfaceEntrypoint {
  readonly subpath: string;
  readonly tier: string;
  readonly apiEquivalent?: string;
  readonly replacement?: string;
  readonly introducedIn?: string;
  readonly removeIn?: string;
}

export interface PublicSurfaceManifest {
  readonly schemaVersion: number;
  readonly ceilings: {
    readonly stableEntrypoints: number;
    readonly rootRuntimeExports: number;
    readonly rootTypeExports: number;
    readonly rootGzipBytes: number;
  };
  readonly entrypoints: readonly PublicSurfaceEntrypoint[];
}

export interface PackageJsonLike {
  readonly exports?: Readonly<Record<string, string | { readonly default?: string; readonly node?: string; readonly types?: string }>>;
}

export interface BundleBudgetCeiling {
  readonly min: number;
  readonly gzip: number;
}

export const PROJECT_ROOT: string;
export const PUBLIC_SURFACE_FILE: string;
export const NODE_ONLY_SUBPATHS: ReadonlySet<string>;

export function loadPublicSurface(filePath?: string): PublicSurfaceManifest;
export function packageSubpath(specifier: string): string;
export function subpathName(subpath: string): string;
export function entrypointsInTier(surface: PublicSurfaceManifest, tier: string): PublicSurfaceEntrypoint[];
export function bundleBudgetKeysForEntrypoint(subpath: string, packageJson?: PackageJsonLike): string[];
export function verifyStableBundleBudgets(options: {
  readonly stableEntrypoints: readonly Pick<PublicSurfaceEntrypoint, "subpath">[];
  readonly packageJson?: PackageJsonLike;
  readonly budgets?: Readonly<Record<string, Partial<BundleBudgetCeiling>>>;
}): string[];
export function sourceFileForExport(packageJson: PackageJsonLike, subpath: string): string;
