# Replica downloads and uploads

`createReplica` returns the initial features in `initialLayers`. Each layer has an `id` and a `features` array. Later downloads arrive in `syncReplica` as `edits`. The checkpoint store keeps the replica ID, generation numbers and paging state. Your app owns the features.

Each entry of `edits` has the `id` of a layer and the lists `adds`, `updates` and `deletes`, whichever of the two forms of the reply the server uses. `adds` and `updates` hold features as the server sends them, and `deletes` holds object IDs.

A store belongs to one client and one user: `user` is a stable ID of the signed-in user, such as the subject of the sign-in token. It is kept in the storage key, so never pass a token. Only the same user at the same server address sees a checkpoint or a pending upload again. When another user signs in, create a new client and a new store. The functions below refuse a store of another client with `honua.offline.other_client`.

When using a store, pass an async `onDownload` callback to both calls. Finish writing the data before the callback resolves. Throwing or rejecting leaves the local checkpoint unchanged. Without the callback, `syncReplica` keeps the old checkpoint when a download is incomplete or needs a full resync, and gives the reason in `checkpointHeld`. Here `saveSnapshot` and `applyChanges` stand for your app's storage transactions.

```ts
import { createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";

const store = createReplicaStore(client, { user: userId });
const first = await createReplica(client, "field-ops", {
  replicaName: "crew-1",
  layers: [0, 1],
  syncModel: "perLayer",
  store,
  onDownload: async ({ replicaId, initialLayers }) => {
    await saveSnapshot(replicaId, initialLayers);
  },
});

let more = first.exceededTransferLimit;
while (more) {
  const page = await syncReplica(client, "field-ops", {
    replicaId: first.replicaId,
    direction: "download",
    store,
    onDownload: async ({ edits, fullResyncRequired }) => {
      await applyChanges(first.replicaId, edits, { replace: fullResyncRequired });
    },
  });
  more = page.exceededTransferLimit;
}
```

If `fullResyncRequired` is true, rebuild the local replica from the replacement data. Keep applying download pages while `exceededTransferLimit` is true. Until the last page is applied, the checkpoint keeps the `serverGen` of the last complete download and stores the position of the next page in `resumeFrom`. After a restart, `exceededTransferLimit` on the saved checkpoint tells you that pages are missing, and the next `syncReplica` continues from `resumeFrom`. A reply with fewer changes than it announces, or with changes in no known form, fails with `honua.replica.incomplete_reply` and leaves the checkpoint as it was; synchronize again. The first download of a replica has no earlier generation to keep, so its checkpoint starts at the page that arrived. Upload-only syncs return the server generation and leave the local download checkpoint unchanged.

With `perLayer`, the SDK preserves each layer's `serverGen` in `layerServerGens`. Each sync sends the generation of every layer, and the lowest one as `replicaServerGen` for servers that accept a single value. Apply downloads idempotently in case you receive the same feature twice.

If saving the initial snapshot fails, the server has already registered the replica. Keep its ID from the callback so you can unregister it before starting over.

## Retrying an upload

Before sending `edits`, `syncReplica` stores them in the checkpoint with an idempotency key and the time. If the reply is lost, call it again with the same edits, or with none, and it sends the stored edits under the same key. The server applies them once. After a reload, `store.get(replicaId)?.pendingUpload` shows whether an upload is still unconfirmed.

```ts
import { type ReplicaLayerEdits, createReplicaStore, syncReplica } from "@honua/sdk/offline";

const store = createReplicaStore(client, { user: userId });
const attributes = { name: "New hydrant", survey_id: crypto.randomUUID() };
const edits: ReplicaLayerEdits[] = [{ id: 0, adds: [{ attributes }] }];
const { addResults } = await syncReplica(client, "field-ops", { replicaId, direction: "upload", store, edits });
```

`addResults` has the object ID (`id`) and the `globalId` that the server gave to each add, in the order of the adds. Write them to your local rows: a replica does not download its own uploads, and the server can give a row another Global ID than the one you sent.

Other edits are refused with `honua.replica.upload_unconfirmed` until the pending upload is settled. If the server rejects the upload, the error carries the server's message and you can send corrected edits. The SDK never repeats an upload by itself. While one upload of a replica runs, a second one fails with `honua.replica.upload_running` where the browser supports locks.

### When a day has passed

The server recognises a repeat for 24 hours. A stored upload whose first attempt is 23 hours old is therefore not sent again, because that could add its rows twice. `syncReplica` throws `honua.replica.upload_outcome_unknown` and keeps the edits in `pendingUpload`. Settle it like this:

1. Look for the rows of the pending edits on the server: updates and deletes by object ID, and adds by a value that only they have, such as `survey_id` above. A Global ID that you sent may not find them, because the server can replace it.
2. Save the checkpoint without the upload: `const { pendingUpload, ...settled } = store.get(replicaId)!; store.save(settled);`
3. Call `syncReplica` with the edits that are missing on the server.

Downloads with `direction: "download"` still work before you settle it.

### Without a store

The server recognises an upload without a key by its content. After a lost reply, make the same call with the same edits, and the rows are saved once. This works for 24 hours and until another upload of the same replica. To repeat the upload after a restart, keep the edits, or the edits with a key.

Two identical uploads that you mean as two count as one repeat as well. When both have to be saved, pass an `idempotencyKey` of its own to each. `createIdempotencyKey()` makes one. Save it with the edits before you send them, and use it again only for a repeat within 24 hours. The result names the key in `idempotencyKey`.

With a store that has no checkpoint for the replica, an `idempotencyKey` is required.
