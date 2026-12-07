import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bundleBudgetKeysForEntrypoint, entrypointsInTier } from "../scripts/lib/public-surface.mjs";
import { MEASURED_BUNDLE_TARGETS, evaluateBudgets } from "../scripts/report-bundle-sizes.mjs";

describe("evaluateBudgets", () => {
  const budgets = {
    ".": { min: 1000, gzip: 400 },
    "/expr": { min: 100, gzip: 40 },
  };

  it("passes when every entry is at or under both ceilings", () => {
    const measurements = {
      ".": { min: 900, gzip: 350 },
      "/expr": { min: 100, gzip: 40 },
    };
    const { failures, missingBudget } = evaluateBudgets(measurements, budgets);
    expect(failures).toHaveLength(0);
    expect(missingBudget).toHaveLength(0);
  });

  it("flags an entry that exceeds the min ceiling", () => {
    const measurements = {
      ".": { min: 1200, gzip: 350 },
      "/expr": { min: 100, gzip: 40 },
    };
    const { failures } = evaluateBudgets(measurements, budgets);
    expect(failures).toHaveLength(1);
    expect(failures[0].key).toBe(".");
    expect(failures[0].minDelta).toBe(200);
    expect(failures[0].gzipDelta).toBeLessThanOrEqual(0);
  });

  it("flags an entry that exceeds only the gzip ceiling", () => {
    const measurements = {
      ".": { min: 900, gzip: 350 },
      "/expr": { min: 90, gzip: 55 },
    };
    const { failures } = evaluateBudgets(measurements, budgets);
    expect(failures).toHaveLength(1);
    expect(failures[0].key).toBe("/expr");
    expect(failures[0].gzipDelta).toBe(15);
  });

  it("reports entries that have no declared budget instead of silently passing", () => {
    const measurements = {
      ".": { min: 900, gzip: 350 },
      "/expr": { min: 90, gzip: 30 },
      "/mystery": { min: 10, gzip: 5 },
    };
    const { failures, missingBudget } = evaluateBudgets(measurements, budgets);
    expect(failures).toHaveLength(0);
    expect(missingBudget).toEqual(["/mystery"]);
  });
});

describe("stable entrypoint bundle-budget coverage", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const publicSurface = JSON.parse(fs.readFileSync(path.join(repoRoot, "config", "public-surface.json"), "utf8"));
  const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const budgets = JSON.parse(fs.readFileSync(path.join(repoRoot, "bundle-budgets.json"), "utf8")).entrypoints;

  it("declares a measured target and ceiling for every browser-targeted stable entrypoint", () => {
    const measured = new Set(MEASURED_BUNDLE_TARGETS);
    const stable = entrypointsInTier(publicSurface, "stable");
    for (const entrypoint of stable) {
      for (const key of bundleBudgetKeysForEntrypoint(entrypoint.subpath, packageJson)) {
        expect(measured.has(key), `${entrypoint.subpath} -> ${key} in report-bundle-sizes.mjs`).toBe(true);
        expect(budgets[key]?.min, `${entrypoint.subpath} -> ${key} min ceiling`).toBeGreaterThan(0);
        expect(budgets[key]?.gzip, `${entrypoint.subpath} -> ${key} gzip ceiling`).toBeGreaterThan(0);
      }
    }
  });
});
