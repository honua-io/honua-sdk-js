/**
 * The reference workbench page: one controller and one workbench from the
 * packed SDK, a renderer stand-in behind the controller's adapter (no map
 * library internals), and plain accessible controls rendered from workbench
 * state. Drafts go to the loopback draft store with `If-Match`.
 *
 * `?draft=<id>` reopens that draft on load.
 *
 * @module
 */

const { createHonuaController, createHonuaWorkbench, HONUA_WORKBENCH_ELEMENT_SOURCE_ID } = await import(
  "/sdk/dist/src/app-controller/index.js"
);

const DRAFT_ID = "permit-review";
const MAP_CENTER = [-157.858, 21.307];

function createReferenceRenderer() {
  const style = {
    version: 8,
    sources: { parcels: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
    layers: [{ id: "parcels-fill", type: "fill", source: "parcels", paint: { "fill-color": "#cccccc" } }],
  };
  const overlays = new Map();
  const annotations = new Map();
  const layer = (id) => style.layers.find((candidate) => candidate.id === id);
  return {
    style,
    overlays,
    annotations,
    getStyle: () => style,
    addLayer: (spec) => style.layers.push(structuredClone(spec)),
    updateLayer: (id, update) => Object.assign(layer(id), structuredClone(update)),
    setLayerPaint: (id, paint) => Object.assign(layer(id), { paint: structuredClone(paint) }),
    removeLayer: (id) => {
      const index = style.layers.findIndex((candidate) => candidate.id === id);
      if (index !== -1) style.layers.splice(index, 1);
      return index !== -1;
    },
    moveLayer: (id) => style.layers.push(...style.layers.splice(style.layers.indexOf(layer(id)), 1)),
    addOverlay: (overlay) => overlays.set(overlay.id, overlay),
    removeOverlay: (id) => overlays.delete(id),
    addAnnotation: (annotation) => annotations.set(annotation.id, annotation),
    removeAnnotation: (id) => annotations.delete(id),
  };
}

function createDraftPersistence(status) {
  return {
    async saveDraft(document, base) {
      const response = await fetch(`/api/drafts/${DRAFT_ID}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": base.concurrencyToken ?? "*" },
        body: JSON.stringify(document),
      });
      if (response.status === 412) return { conflict: true, detail: await response.json() };
      if (!response.ok) throw new Error(`draft store answered ${response.status}`);
      const body = await response.json();
      status(`Saved version ${body.version}.`);
      return { version: body.version, concurrencyToken: response.headers.get("etag") ?? undefined };
    },
  };
}

function element(tag, attributes = {}, text = "") {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  return node;
}

function button(label, onClick, attributes = {}) {
  const node = element("button", { type: "button", ...attributes }, label);
  node.addEventListener("click", onClick);
  return node;
}

function renderToolbar(workbench) {
  const toolbar = element("div", { role: "toolbar", "aria-label": "Map tools" });
  const active = workbench.getActiveTool()?.id;
  for (const tool of workbench.listTools()) {
    toolbar.append(
      button(tool.label, () => workbench.activateTool(tool.id), { "aria-pressed": String(tool.id === active) }),
    );
  }
  return toolbar;
}

function renderMap(workbench, renderer) {
  const map = element("section", { "aria-label": "Map" });
  map.append(element("h2", {}, "Map"));
  map.append(
    button("Place point at map centre", () =>
      workbench.completeDrawing({ geometry: { type: "Point", coordinates: MAP_CENTER }, properties: { permit: "BP-1" } }),
    ),
  );
  const selected = new Set(workbench.getSelectedElements().map((item) => item.id));
  const list = element("ul", { "aria-label": "Drawn elements" });
  for (const item of workbench.getElements()) {
    const entry = element("li");
    entry.append(
      button(`Element ${item.properties?.permit ?? item.id}`, () => workbench.selectElement(item.id), {
        "aria-pressed": String(selected.has(item.id)),
        "data-element-id": item.id,
      }),
    );
    list.append(entry);
  }
  map.append(list);
  map.append(element("p", { "data-testid": "fill-color" }, `Parcel fill ${renderer.style.layers[0].paint["fill-color"]}`));
  return map;
}

function renderPanels(workbench) {
  const nodes = [];
  for (const panel of workbench.getPanels()) {
    const region = element("section", { id: `panel-${panel.id}`, "aria-label": panel.title });
    region.hidden = !panel.open;
    nodes.push(
      button(panel.title, () => workbench.togglePanel(panel.id), {
        "aria-expanded": String(panel.open),
        "aria-controls": `panel-${panel.id}`,
      }),
      region,
    );
  }
  return nodes;
}

function renderComments(workbench, region) {
  region.append(element("h2", {}, "Comments"));
  const list = element("ul");
  for (const comment of workbench.getComments()) list.append(element("li", {}, comment.text));
  const label = element("label", { for: "comment-text" }, "New comment");
  const input = element("textarea", { id: "comment-text" });
  const add = button("Add comment", () => {
    const target = workbench.getSelectedElements()[0];
    if (target) workbench.addComment({ targetId: target.id, text: input.value, coordinate: MAP_CENTER });
  });
  region.append(list, label, input, add);
}

function render({ root, workbench, renderer, state }) {
  root.replaceChildren(element("h1", {}, "Reference workbench"));
  root.append(renderToolbar(workbench), renderMap(workbench, renderer), ...renderPanels(workbench));
  const comments = root.querySelector("#panel-comments");
  if (comments) renderComments(workbench, comments);
  root.append(
    button("Highlight selected", () => workbench.runAction("highlight")),
    button("Save draft", async () => {
      const outcome = await workbench.saveDraft();
      if (outcome.conflict) state.status("Another session saved first. Reopen the draft to continue.");
    }),
    element("p", { role: "status", "data-testid": "status" }, state.message),
  );
}

function highlightAction(controller) {
  return {
    id: "highlight",
    label: "Highlight selected",
    mutationClass: "draft",
    run: ({ workbench }) => {
      for (const item of workbench.getSelectedElements()) {
        workbench.updateElement(item.id, { style: { pointColor: "#b3261e", pointRadius: 9 } });
      }
      controller.setLayerPaint("parcels-fill", { "fill-color": "#1b4f8a" });
    },
  };
}

async function openRequestedDraft(workbench, state) {
  const draftId = new URL(location.href).searchParams.get("draft");
  if (!draftId) return;
  const response = await fetch(`/api/drafts/${draftId}`);
  const document = await response.json();
  workbench.openDraft(document, {
    version: response.headers.get("x-draft-version") ?? undefined,
    concurrencyToken: response.headers.get("etag") ?? undefined,
  });
  state.status(`Reopened version ${workbench.getVersion().version}.`);
}

async function start() {
  const root = document.getElementById("workbench");
  const renderer = createReferenceRenderer();
  const rerender = () => queueMicrotask(() => render({ root, workbench, renderer, state }));
  const state = {
    message: "",
    status: (message) => {
      state.message = message;
      rerender();
    },
  };
  const controller = createHonuaController({ adapter: renderer, sourceIds: ["parcels", HONUA_WORKBENCH_ELEMENT_SOURCE_ID] });
  const workbench = createHonuaWorkbench({
    controller,
    tools: [
      { id: "select", label: "Select", kind: "select" },
      { id: "point", label: "Draw point", kind: "draw-point" },
    ],
    panels: [{ id: "comments", title: "Comments", placement: "end" }],
    actions: [highlightAction(controller)],
    persistence: createDraftPersistence((message) => state.status(message)),
  });
  workbench.subscribe(rerender);
  await openRequestedDraft(workbench, state);
  render({ root, workbench, renderer, state });
  globalThis.__workbenchJourney = { workbench, controller, renderer };
  globalThis.__workbenchJourneyReady = true;
}

await start();
