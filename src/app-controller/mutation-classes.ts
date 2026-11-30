/**
 * Every mutation the controller and the workbench expose, and how long its
 * effect lasts.
 *
 * - `local`: this session only. Gone on reload unless a draft is saved.
 * - `draft`: kept in the workbench draft document the host's persistence hook
 *   stores. Not visible to anyone else until published.
 * - `published`: written to the server, where the server authorizes it and an
 *   agent-made change waits for one human approval. The SDK never grants that
 *   approval; it only hands the proposal to the host's publish hook.
 *
 * @module
 */

export type HonuaMutationClass = "local" | "draft" | "published";

export const HONUA_CONTROLLER_MUTATION_CLASSES = {
  setViewport: "local",
  fitBounds: "local",
  selectFeature: "local",
  selectFeatures: "local",
  clearSelection: "local",
  setVisibility: "local",
  setLayerVisibility: "local",
  setLayerGroupVisibility: "local",
  setLegendItemVisibility: "local",
  addOverlay: "local",
  removeOverlay: "local",
  clearOverlays: "local",
  addAnnotation: "local",
  removeAnnotation: "local",
  clearAnnotations: "local",
  restore: "local",
  refreshSource: "local",
  addSource: "draft",
  updateSource: "draft",
  removeSource: "draft",
  addLayer: "draft",
  updateLayer: "draft",
  moveLayer: "draft",
  removeLayer: "draft",
  setLayerPaint: "draft",
  setLayerLayout: "draft",
  setLayerFilter: "draft",
  saveLayerSourceChanges: "draft",
  discardLayerSourceChanges: "draft",
} as const satisfies Readonly<Record<string, HonuaMutationClass>>;

export const HONUA_WORKBENCH_MUTATION_CLASSES = {
  registerTool: "local",
  activateTool: "local",
  deactivateTool: "local",
  registerPanel: "local",
  openPanel: "local",
  closePanel: "local",
  togglePanel: "local",
  registerAction: "local",
  setFilter: "local",
  clearFilter: "local",
  selectElement: "local",
  completeDrawing: "draft",
  addElement: "draft",
  updateElement: "draft",
  removeElement: "draft",
  addComment: "draft",
  removeComment: "draft",
  saveDraft: "draft",
  openDraft: "draft",
  proposePublication: "published",
} as const satisfies Readonly<Record<string, HonuaMutationClass>>;

export type HonuaControllerMutation = keyof typeof HONUA_CONTROLLER_MUTATION_CLASSES;
export type HonuaWorkbenchMutation = keyof typeof HONUA_WORKBENCH_MUTATION_CLASSES;
