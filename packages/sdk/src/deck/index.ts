/**
 * Layers and a map overlay for deck.gl.
 * @packageDocumentation
 */

export {
  arcLayer,
  h3Layer,
  hexToRgba,
  hexbinLayer,
  paletteToRgba,
  quadbinLayer,
  quadbinToBBox,
  quadbinToTile,
  resolveH3Resolution,
  tileToQuadbin,
  tripsLayer,
} from "./layers.js";
export {
  type BindDeckConfig,
  type DeckLayerBuilder,
  bindDeckToContext,
  createDeckOverlay,
  createTripsAnimator,
} from "./overlay.js";
export type {
  ArcLayerOptions,
  BindDeckOptions,
  CreateDeckOverlayOptions,
  DeckContextLike,
  DeckLayerCtor,
  DeckLayerDescriptor,
  DeckLayerInput,
  DeckLayerKit,
  DeckLayerType,
  DeckMapLike,
  DeckMapTarget,
  DeckOverlayCtor,
  DeckOverlayHandle,
  DeckOverlayLike,
  DeckPaletteInput,
  DeckPickingInfo,
  H3LayerOptions,
  HexbinLayerOptions,
  QuadbinLayerOptions,
  QuadbinTile,
  RgbaColor,
  TripsAnimator,
  TripsAnimatorOptions,
  TripsLayerOptions,
} from "./types.js";
