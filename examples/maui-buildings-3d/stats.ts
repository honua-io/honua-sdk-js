import type { HonuaSource } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { formatHeightSource, isAbortError } from "./data.js";

export interface CountyStatsRequest {
  readonly geoSource: HonuaSource<Record<string, unknown>>;
  readonly signal: AbortSignal;
  readonly isCurrentRun: () => boolean;
}

interface SourceGroup {
  readonly category: string;
  readonly count: number;
}

let countyStatsLoaded = false;

export function isCountyStatsLoaded(): boolean {
  return countyStatsLoaded;
}

function createSourceBarRow(group: SourceGroup, maxCount: number): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "stat-bar-row";

  const label = document.createElement("span");
  label.className = "stat-bar-label";
  const display = formatHeightSource(group.category);
  label.textContent = display;
  label.title = display;

  const track = document.createElement("span");
  track.className = "stat-bar-track";
  const fill = document.createElement("span");
  fill.className = "stat-bar-fill";
  fill.style.width = `${Math.max(3, Math.round((group.count / maxCount) * 100))}%`;
  track.append(fill);

  const count = document.createElement("span");
  count.className = "stat-bar-count";
  count.textContent = group.count.toLocaleString();

  li.append(label, track, count);
  return li;
}

function renderHeightSourceStats(total: number, groups: readonly SourceGroup[]): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-source-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => b.count - a.count);
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren(...sorted.map((group) => createSourceBarRow(group, maxCount)));
}

function renderSourceEmpty(message: string): void {
  const listEl = document.querySelector<HTMLUListElement>("[data-source-bars]");
  if (!listEl) return;
  const li = document.createElement("li");
  li.className = "stat-empty";
  li.textContent = message;
  listEl.replaceChildren(li);
}

export async function loadCountyStats(request: CountyStatsRequest): Promise<void> {
  if (countyStatsLoaded) return;
  try {
    const provider = createSourceAggregationProvider(request.geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({
      kind: "groupBy",
      field: "height_source",
      stat: "count",
      signal: request.signal,
    });
    if (!request.isCurrentRun() || request.signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderHeightSourceStats(result.totalCount ?? result.count ?? sum, result.groups);
      return;
    }
    const count = await request.geoSource.count(undefined, { signal: request.signal });
    if (!request.isCurrentRun() || request.signal.aborted) return;
    const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
    if (totalEl) totalEl.textContent = `${count.toLocaleString()} total`;
    renderSourceEmpty("Server height statistics unavailable.");
  } catch (err) {
    if (isAbortError(err) || !request.isCurrentRun()) return;
    if (!countyStatsLoaded) renderSourceEmpty("Could not load county-wide building statistics.");
  }
}
