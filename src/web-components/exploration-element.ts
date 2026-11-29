/**
 * `<honua-exploration>`: one shared exploration context, declared in markup.
 * Every control in the same document or shadow root whose `exploration`
 * attribute names this element's `id` publishes to and follows that context,
 * through the adapter `./exploration-adapters.js` holds for its tag. An
 * optional `<script type="application/json">` child (or the `interactions`
 * property) carries a declarative interactions block compiled against the
 * bound controls.
 *
 * ```html
 * <honua-exploration id="parcels-view" dataset="parcels" sources="parcels"></honua-exploration>
 * <honua-map id="map" exploration="parcels-view" exploration-layers="parcels-fill"></honua-map>
 * <honua-chart id="zones" exploration="parcels-view" filter-field="zone"></honua-chart>
 * ```
 *
 * Attributes: `dataset` (context dataset id, default the element id),
 * `sources` (comma-separated source ids), `preset` (linked-view preset).
 *
 * @module
 */

import { HTMLElementBase } from "../controls/element-utils.js";
import { createExplorationContext } from "../exploration/context.js";
import type { ExplorationContext, ExplorationViewController, LinkedViewPresetName } from "../exploration/types.js";
import {
  type HonuaCompiledInteractions,
  type HonuaInteractionComponents,
  compileHonuaInteractions,
} from "../interactions/declarative.js";
import {
  HONUA_EXPLORATION_CONTROL_ADAPTERS,
  type HonuaExplorationBindingScope,
  type HonuaExplorationRelease,
} from "./exploration-adapters.js";
import { linkControllerToExploration } from "./exploration-controller-link.js";
import { explorationInteractionComponents } from "./exploration-interactions.js";
import { PanelStatisticsPool } from "./panel-statistics.js";
import type { HonuaWebComponentController } from "./types.js";

/** Shared by every element, since several elements may share one context. */
let viewSequence = 0;

interface ControllerLink {
  count: number;
  readonly release: HonuaExplorationRelease;
}

export class HonuaExplorationElement extends HTMLElementBase {
  #context: ExplorationContext | undefined;
  #ownsContext = false;
  #interactions: unknown;
  #compiled: HonuaCompiledInteractions | undefined;
  #interactionView: ExplorationViewController | undefined;
  #observer: MutationObserver | undefined;
  #statistics: { readonly pool: PanelStatisticsPool; readonly view: ExplorationViewController } | undefined;
  readonly #bound = new Map<HTMLElement, HonuaExplorationRelease>();
  readonly #controllers = new Map<HonuaWebComponentController, ControllerLink>();

  /** The shared context. Created from the attributes on first read unless one was assigned. */
  public get context(): ExplorationContext {
    if (!this.#context) {
      this.#context = createExplorationContext({
        datasetId: this.getAttribute("dataset") ?? (this.id || "exploration"),
        sourceIds: (this.getAttribute("sources") ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
        preset: (this.getAttribute("preset") as LinkedViewPresetName | null) ?? "globalLinked",
      });
      this.#ownsContext = true;
    }
    return this.#context;
  }

  /** Share an existing context, for example one an agent runtime or another view already drives. */
  public set context(context: ExplorationContext) {
    if (context === this.#context) return;
    this.#releaseAll();
    if (this.#ownsContext) this.#context?.dispose();
    this.#context = context;
    this.#ownsContext = false;
    if (this.isConnected) this.#scan();
  }

  /** The declarative interactions block, or `undefined` to read the JSON script child. */
  public get interactions(): unknown {
    return this.#interactions ?? this.#scriptInteractions();
  }

  public set interactions(block: unknown) {
    this.#interactions = block;
    this.#compile();
  }

  /** The last compilation of the interactions block: bound pairs, unsupported pairs and issues. */
  public get compiledInteractions(): HonuaCompiledInteractions | undefined {
    return this.#compiled;
  }

  /** The controls currently bound to this context. */
  public get boundControls(): readonly HTMLElement[] {
    return [...this.#bound.keys()];
  }

  public connectedCallback(): void {
    if (typeof MutationObserver !== "undefined") {
      this.#observer = new MutationObserver(() => this.#scan());
      this.#observer.observe(this.getRootNode(), {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["exploration", "id"],
      });
    }
    this.#scan();
  }

  public disconnectedCallback(): void {
    this.#observer?.disconnect();
    this.#observer = undefined;
    this.#releaseAll();
  }

  #scan(): void {
    const root = this.getRootNode() as Document | ShadowRoot;
    const selector = `[exploration="${this.id.replace(/["\\]/g, "\\$&")}"]`;
    const members = this.id ? [...root.querySelectorAll<HTMLElement>(selector)] : [];
    const current = new Set(members);
    const added = members.filter((element) => !this.#bound.has(element));
    const removed = [...this.#bound.keys()].filter((element) => !current.has(element));
    for (const element of removed) {
      this.#bound.get(element)?.();
      this.#bound.delete(element);
    }
    for (const element of added) this.#bind(element);
    if (added.length > 0 || removed.length > 0 || !this.#compiled) this.#compile();
  }

  #bind(element: HTMLElement): void {
    const adapter = HONUA_EXPLORATION_CONTROL_ADAPTERS.get(element.localName);
    if (!adapter) return;
    const view = this.context.connectView({ id: this.#viewId(element.id || element.localName), role: adapter.role });
    const release = adapter.bind(element, view, this.#scope());
    this.#bound.set(element, () => {
      release();
      view.unbind();
    });
  }

  /** A view id no other binding of this context holds, however many controls share a name. */
  #viewId(name: string): string {
    viewSequence += 1;
    return `${name}#${viewSequence}`;
  }

  #scope(): HonuaExplorationBindingScope {
    return {
      linkController: (controller) => this.#linkController(controller),
      refresh: () => this.#compile(),
      panelStatistic: (source) => this.#panelStatistics().join(source),
    };
  }

  /** The batches shared by the bound charts and indicators, created when the first one joins. */
  #panelStatistics(): PanelStatisticsPool {
    if (!this.#statistics) {
      const view = this.context.connectView({ id: this.#viewId("statistics"), role: "chart" });
      this.#statistics = { pool: new PanelStatisticsPool(view), view };
    }
    return this.#statistics.pool;
  }

  #linkController(controller: HonuaWebComponentController): HonuaExplorationRelease {
    let link = this.#controllers.get(controller);
    if (!link) {
      const view = this.context.connectView({ id: this.#viewId("honua-map-controller"), role: "map" });
      const unlink = linkControllerToExploration(controller, view);
      const release = (): void => {
        unlink();
        view.unbind();
      };
      link = { count: 0, release };
      this.#controllers.set(controller, link);
    }
    link.count += 1;
    const shared = link;
    return () => {
      shared.count -= 1;
      if (shared.count > 0) return;
      shared.release();
      this.#controllers.delete(controller);
    };
  }

  #compile(): void {
    this.#disposeCompiled();
    const block = this.interactions;
    if (block === undefined || !this.isConnected) return;
    this.#interactionView ??= this.context.connectView({ id: this.#viewId("interactions"), role: "custom" });
    const components: HonuaInteractionComponents = explorationInteractionComponents(
      this.boundControls,
      this.#interactionView,
    );
    this.#compiled = compileHonuaInteractions(block, { view: this.#interactionView, components });
  }

  /**
   * Release the previous compilation. A map the renderer already replaced
   * rejects feature-state writes, and that must not stop the recompilation
   * that binds the new map.
   */
  #disposeCompiled(): void {
    const compiled = this.#compiled;
    this.#compiled = undefined;
    try {
      compiled?.dispose();
    } catch {
      return;
    }
  }

  #scriptInteractions(): unknown {
    const script = this.querySelector('script[type="application/json"]');
    if (!script?.textContent) return undefined;
    try {
      return JSON.parse(script.textContent);
    } catch {
      return script.textContent;
    }
  }

  #releaseAll(): void {
    this.#disposeCompiled();
    this.#interactionView?.unbind();
    this.#interactionView = undefined;
    for (const release of this.#bound.values()) release();
    this.#bound.clear();
    this.#statistics?.pool.dispose();
    this.#statistics?.view.unbind();
    this.#statistics = undefined;
  }
}
