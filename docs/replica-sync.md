# Replica downloads and uploads

`createReplica` returns the initial features in `initialLayers`. Each layer has an `id` and a `features` array. Later downloads arrive in `syncReplica` as `edits`. The checkpoint store keeps the replica ID, generation numbers and paging state. Your app owns the features.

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

If `fullResyncRequired` is true, rebuild the local replica from the replacement data. Keep applying download pages while `exceededTransferLimit` is true. Until the last page is applied, the checkpoint keeps the `serverGen` of the last complete download and stores the position of the next page in `resumeFrom`. After a restart, `exceededTransferLimit` on the saved checkpoint tells you that pages are missing, and the next `syncReplica` continues from `resumeFrom`. A reply with fewer changes than it announces fails with `honua.replica.incomplete_reply` and leaves the checkpoint as it was; synchronize again. The first download of a replica has no earlier generation to keep, so its checkpoint starts at the page that arrived. Upload-only syncs return the server generation and leave the local download checkpoint unchanged.

With `perLayer`, the SDK preserves each layer's `serverGen` in `layerServerGens`. Each sync sends the generation of every layer, and the lowest one as `replicaServerGen` for servers that accept a single value. Apply downloads idempotently in case you receive the same feature twice.

If saving the initial snapshot fails, the server has already registered the replica. Keep its ID from the callback so you can unregister it before starting over.

## Retrying an upload

Before sending `edits`, `syncReplica` stores them in the checkpoint with an idempotency key. If the reply is lost, call it again with the same edits, or with none, and it sends the stored edits under the same key. The server applies them once. After a reload, `store.get(replicaId)?.pendingUpload` shows whether an upload is still unconfirmed.

```ts
import { type ReplicaLayerEdits, createReplicaStore, syncReplica } from "@honua/sdk/offline";

const store = createReplicaStore(client, { user: userId });
const edits: ReplicaLayerEdits[] = [{ id: 0, adds: [{ attributes: { name: "New hydrant" } }] }];
await syncReplica(client, "field-ops", { replicaId, direction: "upload", store, edits });
```

Other edits are refused with `honua.replica.upload_unconfirmed` until the pending upload is settled. If the server rejects the upload, the error carries the server's message and you can send corrected edits. Without a stored checkpoint, pass your own `idempotencyKey` and use it again for the retry. The SDK never repeats an upload by itself. While one upload of a replica runs, a second one fails with `honua.replica.upload_running` where the browser supports locks.
