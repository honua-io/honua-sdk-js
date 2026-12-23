import { formatLabel } from "./format.js";
import type { LayerEntry } from "./types.js";

const looksLikeIdentifier = (label: string) => /^\S*[-_]\S*$/.test(label);

/** The layers with the one of the source in front, or with its legend brought up to date. */
export function withPrimaryLayer(
  layers: readonly LayerEntry[],
  { id, label, color, legendItems }: Pick<LayerEntry, "id" | "label" | "color" | "legendItems">,
): LayerEntry[] {
  if (layers.some((layer) => layer.id === id)) {
    return layers.map((layer) => (layer.id === id && legendItems ? { ...layer, legendItems } : layer));
  }
  const name = label === id && looksLikeIdentifier(label) ? formatLabel(label) : label;
  return [{ id, label: name, visible: true, kind: "primary", color, legendItems, interactive: true }, ...layers];
}

export const withoutPrimaryLayer = (layers: readonly LayerEntry[], sourceId: string | null): LayerEntry[] =>
  layers.filter(({ id, kind }) => kind !== "primary" || id !== sourceId);
