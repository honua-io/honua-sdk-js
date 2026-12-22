# Saving offline downloads

`createReplica` returns the initial features in `initialLayers`. Each layer has an `id` and a `features` array. Later downloads arrive in `syncReplica` as `edits`. The checkpoint store keeps the replica ID, generation numbers and paging state. Your app owns the features.

When using a store, pass an async `onDownload` callback to both calls. Finish writing the data before the callback resolves. Throwing or rejecting leaves the local checkpoint unchanged. Here `saveSnapshot` and `applyChanges` stand for your app's storage transactions.

```ts
import { createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";

const store = createReplicaStore();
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

If `fullResyncRequired` is true, rebuild the local replica from the replacement data. Keep applying download pages while `exceededTransferLimit` is true. The same flag is available on the saved checkpoint after a restart. Upload-only syncs return the server generation and leave the local download checkpoint unchanged.

With `perLayer`, the SDK preserves each layer's `serverGen` in `layerServerGens`. Honua accepts a single `replicaServerGen` on sync, so the SDK sends the lowest confirmed generation. Apply downloads idempotently in case you receive the same feature twice.

If saving the initial snapshot fails, the server has already registered the replica. Keep its ID from the callback so you can unregister it before starting over. If an upload was part of a failed sync, reconcile the server's changes before resubmitting edits. Use download-only requests to resume paging.
