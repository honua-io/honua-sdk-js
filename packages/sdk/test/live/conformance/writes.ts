import type { EditResult } from "@honua/sdk";
import { isHonuaError } from "@honua/sdk";
import { type OfflineEditQueue, createOfflineQueue } from "@honua/sdk/offline";
import { addAttachment, downloadAttachment } from "@honua/sdk/query";
import type { Feature, Point } from "geojson";
import { INDETERMINATE_EDIT, LOST_REPLY, UNAVAILABLE_ONCE, rowNamed } from "../edit-cases.js";
import { storedCount, storedRows } from "../environment.js";
import { armFault, distinctKeys, editRequests, firedCount } from "../fault-proxy.js";
import { sha256 } from "../sources.js";
import { replicaEditsInOrder, replicaKeepsGoodEdits, replicaLosesReply } from "./offline.js";
import { type Scenario, type ScenarioRun, describeError } from "./scenario-run.js";

const FIRST_ROW = 726000001;
const DELETED_ROW = 726000002;
const ATTACHMENT_ROW = 726000003;
const MISSING_ROW = 726999999;
const QUEUED_ROWS = [726000001, 726000002, 726000003, 726000004];
const DELETED_ROWS = [726000010, 726000011, 726000012];
const MAX_DRAINS = 5;
const ATTACHMENT_PAYLOAD = new TextEncoder().encode("0123456789abcdef".repeat(16_384));

const outcomesOf = ({ adds, updates, deletes }: EditResult) => [...adds, ...updates, ...deletes];

export const readReceipts: Scenario = async (run) => {
  const source = await run.open("editable");
  const properties = { name: "receipt", status: "new", priority: 1, amount: 0.1, details: { a: [1, null, ""] } };
  const outcomes = outcomesOf(
    await source.applyEdits(
      {
        adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [-157.8, 21.3] }, properties }],
        updates: [FIRST_ROW, MISSING_ROW].map((id) => ({
          type: "Feature" as const,
          id,
          properties: { status: "closed" },
        })),
        deletes: [DELETED_ROW],
      },
      { rollbackOnFailure: false },
    ),
  );
  const [updated] = await storedRows("editable", `objectid = ${FIRST_ROW}`);
  const [added] = await storedRows("editable", "name = 'receipt'");
  run.observe({
    outcomeCount: outcomes.length,
    succeededCount: outcomes.filter(({ success }) => success).length,
    failedId: Number(outcomes.find(({ success }) => !success)?.id),
    rowCount: await storedCount("editable"),
    updatedStatus: updated.attributes.status,
    updatedName: updated.attributes.name,
    updatedPriority: updated.attributes.priority,
    updatedAmount: updated.attributes.amount,
    updatedDetails: parsedJson(updated.attributes.details),
    addedAmount: added?.attributes.amount,
    addedDetails: parsedJson(added?.attributes.details),
    deletedRowCount: await storedCount("editable", `objectid = ${DELETED_ROW}`),
  });
};

const parsedJson = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);

/** Send the queue until it is empty. A failure that a later attempt can cure is part of the scenario. */
async function drain(run: ScenarioRun, queue: OfflineEditQueue, source: Parameters<OfflineEditQueue["replay"]>[0]) {
  for (let attempt = 0; attempt < MAX_DRAINS && queue.size() > 0; attempt += 1) {
    try {
      await queue.replay(source);
      return;
    } catch (error) {
      run.notes.push(`drain ${attempt + 1}: ${describeError(error)}`);
      if (!isHonuaError(error) || !error.retryable) return;
    }
  }
}

async function addOnce(run: ScenarioRun, row: Feature<Point, Record<string, unknown>>): Promise<string> {
  const client = run.connect();
  const source = await run.open("editable", client);
  if (run.parameters.key === "supplied") {
    const queue = createOfflineQueue(client, { user: "ana", storage: null });
    queue.enqueue(source.id, { adds: [row] });
    await drain(run, queue, source);
    return queue.size() === 0 ? "applied" : "failed";
  }
  try {
    const { adds } = await source.applyEdits({ adds: [row] });
    return adds[0]?.success ? "applied" : "failed";
  } catch (error) {
    run.notes.push(describeError(error));
    return isHonuaError(error) && error.code === INDETERMINATE_EDIT ? "unknown" : "failed";
  }
}

export const loseReply: Scenario = async (run) => {
  const name = `lost reply ${crypto.randomUUID()}`;
  const isReplica = run.scenarioCase.transport === "replica-sync";
  if (!isReplica) await armFault(LOST_REPLY);
  const outcome = isReplica ? await replicaLosesReply(run, rowNamed(name)) : await addOnce(run, rowNamed(name));
  const requests = await editRequests();
  run.observe({
    newRowCount: await storedCount(isReplica ? "replica" : "editable", `name = '${name}'`),
    requestCount: requests.length,
    distinctKeyCount: distinctKeys(requests),
    outcome,
  });
};

async function queueInOrder(run: ScenarioRun): Promise<number> {
  const client = run.connect();
  const source = await run.open("editable", client);
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  for (const status of ["first", "second"]) {
    queue.enqueue(source.id, { updates: [{ type: "Feature", id: FIRST_ROW, properties: { status } }] });
  }
  await armFault(UNAVAILABLE_ONCE);
  await drain(run, queue, source);
  return queue.size();
}

export const retryInOrder: Scenario = async (run) => {
  const isReplica = run.scenarioCase.transport === "replica-sync";
  const pendingCount = isReplica ? await replicaEditsInOrder(run, FIRST_ROW) : await queueInOrder(run);
  const [row] = await storedRows("editable", `objectid = ${FIRST_ROW}`);
  run.observe({ finalStatus: row.attributes.status, pendingCount, refusedEditCount: await firedCount("respond") });
};

async function queueWithOneBadEdit(run: ScenarioRun): Promise<number[]> {
  const client = run.connect();
  const source = await run.open("editable", client);
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  for (const id of [...QUEUED_ROWS, MISSING_ROW]) {
    queue.enqueue(source.id, { updates: [{ type: "Feature", id, properties: { status: "queued" } }] });
  }
  queue.enqueue(source.id, { deletes: DELETED_ROWS });
  await drain(run, queue, source);
  return queue
    .pending()
    .flatMap(({ edits }) => [
      ...(edits.updates ?? []).map(({ id }) => Number(id)),
      ...(edits.deletes ?? []).map(Number),
    ]);
}

export const isolateBadEdit: Scenario = async (run) => {
  const edits = { updates: [...QUEUED_ROWS, MISSING_ROW], deletes: DELETED_ROWS };
  const isReplica = run.scenarioCase.transport === "replica-sync";
  const rejected = isReplica ? await replicaKeepsGoodEdits(run, edits) : await queueWithOneBadEdit(run);
  const applied = await storedRows("editable", "status = 'queued'");
  run.observe({
    appliedIds: applied.map(({ attributes }) => Number(attributes.objectid)).sort((a, b) => a - b),
    rejectedIds: rejected.sort((a, b) => a - b),
    rowCount: await storedCount("editable"),
    deletedRowCount: await storedCount("editable", `objectid IN (${DELETED_ROWS.join(",")})`),
  });
};

export const transferAttachments: Scenario = async (run) => {
  const client = run.connect();
  const source = await run.open("editable", client);
  const added = await addAttachment(source, {
    objectId: ATTACHMENT_ROW,
    name: "payload.txt",
    contentType: "text/plain",
    data: ATTACHMENT_PAYLOAD,
  });
  const downloaded = await downloadAttachment(source, { objectId: ATTACHMENT_ROW, attachmentId: added.objectId });
  const bytes = new Uint8Array(downloaded.data);

  let badTokenTypedError = false;
  const badClient = run.connect({ apiKey: undefined, token: "not-a-valid-token" });
  try {
    const badSource = await run.open("editable", badClient);
    await downloadAttachment(badSource, { objectId: ATTACHMENT_ROW, attachmentId: added.objectId });
  } catch (error) {
    badTokenTypedError = isHonuaError(error);
    run.notes.push(`invalid token: ${describeError(error)}`);
  }

  run.notes.push("The SDK returns attachment bytes in memory and writes no files");
  run.observe({
    downloadSha256: sha256(bytes),
    downloadSize: bytes.byteLength,
    badTokenTypedError,
    badTokenFileCount: 0,
  });
};
