import { readFileSync } from "node:fs";
import path from "node:path";
import { parquetMetadata } from "hyparquet";
import { expect, it } from "vitest";

import type { Query, Result, Source } from "../src/contract/types.js";
import type { PublicationRangeRead } from "../src/export/index.js";
import {
  FIXTURE_DESCRIPTOR,
  FIXTURE_DIRECTORY,
  FIXTURE_STAMP,
  MERGED_MULTIPART_PARCEL,
  parquetRequests,
  publicationTestBed,
  rewrittenParquet,
} from "./helpers/publication-fixture.js";
import type { RangeServer } from "./helpers/publication-fixture.js";

const { served, pairedSource, track } = publicationTestBed();
const PARQUET_PATH = "/maui/parcels.parquet";
const TINY_BYTE_BUDGET = { maxBytes: 4_096, maxTimeToFirstResultMs: 10_000 };

function rowGroupCount(file: string): number {
  const bytes = readFileSync(file);
  return parquetMetadata(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).row_groups.length;
}

function servedRanges(server: RangeServer): PublicationRangeRead[] {
  return parquetRequests(server)
    .filter((entry) => entry.method === "GET")
    .map((entry) => {
      const [, start, last] = /^bytes=(\d+)-(\d+)$/.exec(entry.range ?? "")!;
      return { start: Number(start), end: Number(last) + 1, bytes: entry.bytes };
    });
}

it("reports every range a cold lookup fetched, matching what the host sent, and streams each one as it arrives", async () => {
  const server = await served();
  const source = await pairedSource(server);
  const progress: PublicationRangeRead[] = [];
  const lookup = await source.lookup(MERGED_MULTIPART_PARCEL, { onRange: (range) => progress.push(range) });
  const totalRowGroups = rowGroupCount(path.join(FIXTURE_DIRECTORY, "parcels.parquet"));

  expect(lookup.answeredBy).toBe("geoparquet");
  expect(lookup.reads.fileBytes).toBe(FIXTURE_DESCRIPTOR.artifacts.geoparquet.bytes);
  expect(lookup.reads.ranges).toEqual(servedRanges(server));
  expect(progress).toEqual(lookup.reads.ranges);
  expect(lookup.reads.rangeCount).toBe(lookup.reads.ranges.length);
  expect(lookup.reads.bytesRead).toBe(server.bytesSent(PARQUET_PATH));
  expect(lookup.reads.ranges[0]?.end).toBe(lookup.reads.fileBytes);
  expect(lookup.reads.rowGroupsScanned).toBe(lookup.plan.rowGroups.length);
  expect(lookup.reads.rowGroupsScanned + lookup.reads.rowGroupsSkipped).toBe(totalRowGroups);
  expect(lookup.plan.totalRowGroups).toBe(totalRowGroups);
});

it("keeps answering and counting when a progress callback throws", async () => {
  const server = await served();
  const source = await pairedSource(server);
  const [failing, quiet] = await Promise.all([
    source.lookup(MERGED_MULTIPART_PARCEL, {
      onRange: () => {
        throw new Error("progress view failed");
      },
    }),
    source.lookup(MERGED_MULTIPART_PARCEL),
  ]);
  expect(failing.answeredBy).toBe("geoparquet");
  expect(quiet.answeredBy).toBe("geoparquet");
  expect(failing.reads.rangeCount).toBeGreaterThan(0);
});

it("leaves the cached footer out of a warm lookup's ranges", async () => {
  const server = await served();
  const source = await pairedSource(server);
  const cold = await source.lookup(MERGED_MULTIPART_PARCEL);
  const sentBefore = server.bytesSent(PARQUET_PATH);
  const warm = await source.lookup(MERGED_MULTIPART_PARCEL);
  expect(warm.reads.ranges.some((range) => range.end === warm.reads.fileBytes)).toBe(false);
  expect(warm.reads.bytesRead).toBe(server.bytesSent(PARQUET_PATH) - sentBefore);
  expect(warm.reads.bytesRead).toBeLessThan(cold.reads.bytesRead);
});

it("counts scanned and skipped row groups of a file with many known row groups", async () => {
  const layout = {
    orderBy: "hash(tmk_txt)",
    copyOptions: "ROW_GROUP_SIZE_BYTES 8192, DICTIONARY_SIZE_LIMIT 4096, DICTIONARY_COMPRESSION_RATIO_THRESHOLD 0",
  };
  const rewritten = await rewrittenParquet("*", FIXTURE_STAMP, layout);
  track(rewritten.cleanup);
  const server = await served(rewritten.overrides);
  const lookup = await (await pairedSource(server)).lookup(MERGED_MULTIPART_PARCEL);
  expect(lookup.plan.totalRowGroups).toBeGreaterThan(1);
  expect(lookup.reads.rowGroupsScanned).toBe(1);
  expect(lookup.reads.rowGroupsSkipped).toBe(lookup.plan.totalRowGroups - 1);
  expect(lookup.reads.bytesRead).toBe(server.bytesSent(PARQUET_PATH));
});

it("reports a bbox query's ranges and pruned row groups", async () => {
  const server = await served();
  const source = await pairedSource(server);
  const bbox = FIXTURE_DESCRIPTOR.bounds as [number, number, number, number];
  const progress: PublicationRangeRead[] = [];
  const answer = await source.queryBbox(bbox, { onRange: (range) => progress.push(range) });
  expect(answer.answeredBy).toBe("geoparquet");
  expect(answer.reads.ranges).toEqual(servedRanges(server));
  expect(progress).toEqual(answer.reads.ranges);
  expect(answer.reads.rowGroupsScanned).toBe(answer.plan.rowGroups.length);
  expect(answer.reads.rowGroupsSkipped).toBe(answer.plan.prunedRowGroups);
});

it("reports the footer read and no scanned row groups when the live service answers", async () => {
  const server = await served();
  const live = {
    async query(_query: Query): Promise<Result> {
      return { features: [], exceededTransferLimit: false };
    },
  } as Source;
  const source = await pairedSource(server, {
    budget: TINY_BYTE_BUDGET,
    serverSource: live,
  });
  const lookup = await source.lookup(MERGED_MULTIPART_PARCEL);
  expect(lookup.answeredBy).toBe("server");
  expect(lookup.reads.rowGroupsScanned).toBe(0);
  expect(lookup.reads.ranges).toEqual(servedRanges(server));
  expect(lookup.reads.bytesRead).toBe(server.bytesSent(PARQUET_PATH));
});
