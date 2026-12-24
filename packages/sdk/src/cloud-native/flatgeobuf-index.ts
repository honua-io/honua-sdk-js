import type { BBox } from "geojson";
import { bboxesIntersect } from "../bbox-geometry.js";
import { type ByteSpan, type RemoteBytes, readSpans } from "../remote-bytes.js";
import type { FlatGeobufHeader } from "./types.js";

/** A box of four numbers and the place of what it covers. */
const NODE_BYTES = 40;

/** The first and last node of a level, counted from the root of the tree. */
interface NodeSpan {
  readonly start: number;
  readonly end: number;
}

const nodeSizeOf = ({ indexNodeSize }: FlatGeobufHeader): number => Math.max(indexNodeSize, 2);

/** The levels of the tree from the features at the bottom to the root. The file stores them from the root down. */
function treeLevels(header: FlatGeobufHeader): NodeSpan[] {
  const sizes = [header.featuresCount];
  do sizes.push(Math.ceil(sizes[sizes.length - 1] / nodeSizeOf(header)));
  while (sizes[sizes.length - 1] > 1);
  let end = sizes.reduce((total, size) => total + size, 0);
  return sizes.map((size) => {
    const level = { start: end - size, end };
    end -= size;
    return level;
  });
}

export const hasIndex = ({ featuresCount, indexNodeSize }: FlatGeobufHeader): boolean =>
  featuresCount > 0 && indexNodeSize > 0;

export const indexLength = (header: FlatGeobufHeader): number =>
  hasIndex(header) ? treeLevels(header)[0].end * NODE_BYTES : 0;

/** A feature by its number in the file, and where it is stored. */
export interface StoredRow {
  readonly row: number;
  readonly span: ByteSpan;
}

export interface FeatureIndex {
  readonly header: FlatGeobufHeader;
  readonly bytes: RemoteBytes;
  /** Where the index starts in the file. */
  readonly start: number;
}

interface TreeNode {
  readonly index: number;
  readonly box: BBox;
  /** The first node below this one, or the place of a feature behind the index. */
  readonly target: number;
}

function readNodes(bytes: Uint8Array, first: number): TreeNode[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.byteLength / NODE_BYTES }, (_, i) => {
    const at = i * NODE_BYTES;
    const box = [0, 8, 16, 24].map((offset) => view.getFloat64(at + offset, true)) as BBox;
    return { index: first + i, box, target: Number(view.getBigUint64(at + 32, true)) };
  });
}

async function loadNodes({ bytes, start }: FeatureIndex, spans: readonly NodeSpan[]): Promise<TreeNode[][]> {
  const parts = await readSpans(
    bytes,
    spans.map((span) => ({ start: start + span.start * NODE_BYTES, end: start + span.end * NODE_BYTES })),
  );
  return parts.map((part, i) => readNodes(part, spans[i].start));
}

/** The features of some spans of the lowest level. A feature ends where the next one starts. */
async function loadRows(
  index: FeatureIndex,
  spans: readonly NodeSpan[],
  covers: (box: BBox) => boolean,
): Promise<StoredRow[]> {
  const [features] = treeLevels(index.header);
  const firstByte = index.start + indexLength(index.header);
  const withNext = spans.map(({ start, end }) => ({ start, end: Math.min(end + 1, features.end) }));
  return (await loadNodes(index, withNext)).flatMap((nodes, i) =>
    nodes.flatMap(({ index: node, box, target }, at) => {
      if (node >= spans[i].end || !covers(box)) return [];
      const next = nodes[at + 1]?.target;
      const end = next === undefined ? undefined : firstByte + next;
      return [{ row: node - features.start, span: { start: firstByte + target, end } }];
    }),
  );
}

export async function findRows(index: FeatureIndex, box: BBox): Promise<StoredRow[]> {
  const levels = treeLevels(index.header);
  const covers = (nodeBox: BBox) => bboxesIntersect(nodeBox, box);
  let spans: NodeSpan[] = [levels[levels.length - 1]];
  for (let level = levels.length - 1; level > 0 && spans.length; level -= 1) {
    const nodes = (await loadNodes(index, spans)).flat().filter((node) => covers(node.box));
    spans = nodes.map(({ target }) => ({
      start: target,
      end: Math.min(target + nodeSizeOf(index.header), levels[level - 1].end),
    }));
  }
  return spans.length ? loadRows(index, spans, covers) : [];
}

/** The features from one number up to another in the order of the file. */
export function rowsBetween(index: FeatureIndex, first: number, end: number): Promise<StoredRow[]> {
  const { start } = treeLevels(index.header)[0];
  const last = Math.min(end, index.header.featuresCount);
  return first < last
    ? loadRows(index, [{ start: start + first, end: start + last }], () => true)
    : Promise.resolve([]);
}
