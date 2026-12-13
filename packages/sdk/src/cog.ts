export { createCogSource, validateTiffHeader } from "./cog-source.js";
export type { CogHeaderInfo } from "./cog-source.js";

export type RasterValueArray =
  | ArrayLike<number>
  | Float32Array
  | Float64Array
  | Uint8Array
  | Uint8ClampedArray
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array;

export interface RasterStatsOptions {
  readonly nodata?: number | null;
  readonly bins?: number;
}

export interface RasterHistogramBin {
  readonly min: number;
  readonly max: number;
  readonly count: number;
}

export interface RasterStats {
  readonly count: number;
  readonly validCount: number;
  readonly nodataCount: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p50: number;
  readonly p95: number;
  readonly histogram: readonly RasterHistogramBin[];
}

function quantileSorted(sorted: Float64Array, q: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0];
  const idx = Math.max(0, Math.min(n - 1, q * (n - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Compute pixel-level summary statistics (`min`, `max`, `mean`, `p50`, `p95`, and histogram)
 * directly over numeric COG raster band buffers (`Float32Array`, `Uint8Array`, `Int16Array`, etc.).
 */
export function computeRasterStats(values: RasterValueArray, options: RasterStatsOptions = {}): RasterStats {
  const count = values.length;
  const nodata = options.nodata;
  const nodataIsNaN = typeof nodata === "number" && Number.isNaN(nodata);
  const binCount = Math.max(1, Math.min(256, Math.floor(options.bins ?? 16)));

  const validList: number[] = [];
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;

  for (let i = 0; i < count; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (nodata != null && !nodataIsNaN && v === nodata) continue;
    validList.push(v);
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }

  const validCount = validList.length;
  const nodataCount = count - validCount;
  if (validCount === 0) {
    return {
      count,
      validCount: 0,
      nodataCount: count,
      min: Number.NaN,
      max: Number.NaN,
      mean: Number.NaN,
      p50: Number.NaN,
      p95: Number.NaN,
      histogram: [],
    };
  }

  const sorted = Float64Array.from(validList).sort();
  const mean = sum / validCount;
  const p50 = quantileSorted(sorted, 0.5);
  const p95 = quantileSorted(sorted, 0.95);

  const histogram: RasterHistogramBin[] = [];
  if (max === min) {
    histogram.push({ min, max, count: validCount });
  } else {
    const counts = new Uint32Array(binCount);
    const span = max - min;
    for (let i = 0; i < validCount; i += 1) {
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((sorted[i] - min) / span) * binCount)));
      counts[idx] += 1;
    }
    const step = span / binCount;
    for (let i = 0; i < binCount; i += 1) {
      histogram.push({
        min: min + i * step,
        max: i === binCount - 1 ? max : min + (i + 1) * step,
        count: counts[i],
      });
    }
  }

  return { count, validCount, nodataCount, min, max, mean, p50, p95, histogram };
}
