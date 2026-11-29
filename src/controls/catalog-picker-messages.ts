import type { HonuaCatalogFacetKind } from "./catalog-picker-facets.js";
import type { HonuaCatalogPickerStatus } from "./catalog-picker.js";

/** Every string the catalog picker shows or announces; assign a partial set through `element.messages`. */
export interface HonuaCatalogPickerMessages {
  readonly label: string;
  readonly searchLabel: string;
  readonly searchAction: string;
  readonly noCatalog: string;
  readonly resultsLabel: string;
  readonly untitledResult: (position: number) => string;
  readonly selectedMarker: string;
  readonly facetsLabel: string;
  readonly facetLegends: Readonly<Record<HonuaCatalogFacetKind, string>>;
  readonly facetValue: (value: string, count: number) => string;
  readonly noFacetMatches: string;
  readonly status: Readonly<Record<HonuaCatalogPickerStatus, string>>;
}

export const CATALOG_PICKER_MESSAGES: HonuaCatalogPickerMessages = Object.freeze({
  label: "Catalog picker",
  searchLabel: "Search datasets",
  searchAction: "Search",
  noCatalog: "Connect a catalog to search datasets.",
  resultsLabel: "Catalog results",
  untitledResult: (position: number) => `Dataset ${position}`,
  selectedMarker: "Selected",
  facetsLabel: "Refine results",
  facetLegends: Object.freeze({ theme: "Theme", format: "Format", publisher: "Publisher" }),
  facetValue: (value: string, count: number) => `${value} (${count})`,
  noFacetMatches: "No results match the selected filters.",
  status: Object.freeze({
    idle: "Search the catalog to choose a dataset.",
    loading: "Searching catalog…",
    ready: "Choose a dataset from the results.",
    empty: "No datasets found. Try another search.",
    selecting: "Opening dataset…",
    selected: "Dataset selected.",
    unsupported: "This dataset cannot be opened in this workspace. Choose another result.",
    error: "The catalog request failed. Try again.",
  }),
});
