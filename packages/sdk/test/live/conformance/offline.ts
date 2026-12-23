import { isHonuaError } from "@honua/sdk";
import {
  type ReplicaLayerEdits,
  type SyncReplicaOptions,
  type SyncReplicaResult,
  createReplica,
  createReplicaStore,
  syncReplica,
} from "@honua/sdk/offline";
import type { Feature, Point } from "geojson";
import { INDETERMINATE_EDIT, LOST_REPLY, UNAVAILABLE_ONCE } from "../edit-cases.js";
import { LAYERS, type LayerName, SERVICE, editOnServer, storedRows } from "../environment.js";
import { armFault } from "../fault-proxy.js";
import { idsHash, sha256 } from "../sources.js";
import { type Scenario, type ScenarioRun, describeError } from "./scenario-run.js";

type Attributes = Readonly<Record<string, unknown>>;
interface WireRow {
  readonly attributes: Attributes;
}

const CONFLICT_ROW = 727000001;

/** The rows an app keeps on the device, filled by what the SDK hands over. */
class LocalRows {
  readonly #rows = new Map<string, Attributes>();

  put(rows: readonly unknown[] = []): void {
    for (const { attributes } of rows as readonly WireRow[]) this.#rows.set(String(attributes.objectid), attributes);
  }

  apply({ edits }: Pick<SyncReplicaResult, "edits">): void {
    for (const { addFeatures, updateFeatures, deleteIds } of edits) {
      this.put(addFeatures as readonly unknown[]);
      this.put(updateFeatures as readonly unknown[]);
      for (const id of (deleteIds as readonly unknown[] | undefined) ?? []) this.#rows.delete(String(id));
    }
  }

  get(id: number): Attributes | undefined {
    return this.#rows.get(String(id));
  }

  get identified() {
    return [...this.#rows.keys()].map((id) => ({ id }));
  }

  get rowsHash(): string {
    const rows = [...this.#rows.values()].sort((a, b) => Number(a.objectid) - Number(b.objectid));
    return sha256(
      rows
        .map(({ objectid, globalid, name, status, amount }) =>
          [objectid, String(globalid).toLowerCase(), name, status, amount].join("|"),
        )
        .join(","),
    );
  }
}

async function startReplica(run: ScenarioRun, layer: LayerName) {
  const client = run.connect();
  const store = createReplicaStore({ storage: null });
  const local = new LocalRows();
  const { replicaId } = await createReplica(client, SERVICE, {
    replicaName: `${run.scenarioCase.scenario} ${crypto.randomUUID()}`,
    layers: [LAYERS[layer]],
    syncModel: "perLayer",
    store,
    onDownload: ({ initialLayers }) => local.put(initialLayers[0].features),
  });
  const sync = (options: Omit<SyncReplicaOptions, "replicaId" | "store"> = {}) =>
    syncReplica(client, SERVICE, { replicaId, store, ...options });
  return { replicaId, store, local, sync, layerId: LAYERS[layer] };
}

type Replica = Awaited<ReturnType<typeof startReplica>>;

/** Upload edits, and finish an upload whose first attempt failed the way the SDK asks for: without new edits. */
async function upload(run: ScenarioRun, { sync, layerId }: Replica, edits: Omit<ReplicaLayerEdits, "id">) {
  try {
    return await sync({ direction: "upload", edits: [{ id: layerId, ...edits }], rollbackOnFailure: false });
  } catch (error) {
    run.notes.push(`first upload: ${describeError(error)}`);
    if (!isHonuaError(error) || !error.retryable) throw error;
    return await sync({ direction: "upload" });
  }
}

export async function replicaLosesReply(run: ScenarioRun, row: Feature<Point, Attributes>): Promise<string> {
  if (run.parameters.key === "absent") {
    run.notes.push("The SDK has no upload without an idempotency key, so this runs the upload with a generated one");
  }
  const replica = await startReplica(run, "replica");
  await armFault(LOST_REPLY);
  const [x, y] = row.geometry.coordinates;
  const { name, status, amount } = row.properties;
  const attributes = { name, status, amount, globalid: crypto.randomUUID() };
  const adds = [{ attributes, geometry: { x, y } }];
  try {
    await upload(run, replica, { adds });
    return "applied";
  } catch (error) {
    run.problems.push(`upload: ${describeError(error)}`);
    return isHonuaError(error) && error.code === INDETERMINATE_EDIT ? "unknown" : "failed";
  }
}

export async function replicaEditsInOrder(run: ScenarioRun, objectid: number): Promise<number> {
  const replica = await startReplica(run, "editable");
  await armFault(UNAVAILABLE_ONCE);
  for (const status of ["first", "second"])
    await upload(run, replica, { updates: [{ attributes: { objectid, status } }] });
  return replica.store.get(replica.replicaId)?.pendingUpload ? 1 : 0;
}

export async function replicaKeepsGoodEdits(
  run: ScenarioRun,
  { updates, deletes }: { readonly updates: readonly number[]; readonly deletes: readonly number[] },
): Promise<number[]> {
  const replica = await startReplica(run, "editable");
  await run.step("upload", async () => {
    await upload(run, replica, {
      updates: updates.map((objectid) => ({ attributes: { objectid, status: "queued" } })),
      deletes,
    });
    return undefined;
  });
  const pending = replica.store.get(replica.replicaId)?.pendingUpload?.edits ?? [];
  return pending.flatMap((layer) => [
    ...(layer.updates ?? []).map((row) => Number((row.attributes as Attributes).objectid)),
    ...(layer.deletes ?? []).map(Number),
  ]);
}

export const roundTrip: Scenario = async (run) => {
  const { local, sync } = await startReplica(run, "replica");
  run.observe({ downloadedCount: local.identified.length, downloadedIdsSha256: idsHash(local.identified) });
  editOnServer();
  await sync({ direction: "download", onDownload: (result) => local.apply(result) });
  run.observe({
    localCount: local.identified.length,
    localIdsSha256: idsHash(local.identified),
    localRowsSha256: local.rowsHash,
  });
};

export const resolveConflict: Scenario = async (run) => {
  const { local, sync, layerId } = await startReplica(run, "replica");
  const edited = { ...local.get(CONFLICT_ROW), status: "client-edited" };
  local.put([{ attributes: edited }]);
  editOnServer();
  run.problems.push("resolve: the SDK can neither ask for a manual conflict review nor resolve a conflict");
  await run.step("synchronize", async () => {
    const { conflicts } = await sync({
      edits: [{ id: layerId, updates: [{ attributes: edited }] }],
      onDownload: (result) => local.apply(result),
    });
    run.notes.push(`conflicts: ${JSON.stringify(conflicts)}`);
    return { conflictIds: conflicts.map(({ objectId }) => objectId) };
  });
  const [stored] = await storedRows("replica", `objectid = ${CONFLICT_ROW}`);
  run.observe({ finalServerStatus: stored.attributes.status, finalLocalStatus: local.get(CONFLICT_ROW)?.status });
};
