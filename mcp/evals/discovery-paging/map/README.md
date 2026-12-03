# Replaying a map submission

Follow the [fixture instructions](../README.md) to start the development or final deployment and prepare the frozen public JavaScript build. Use Playwright from the SDK workspace and Chromium from the matching Playwright installation. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` when using an existing local Chromium binary.

From the discovery-paging directory, generate an app with a private ordinary request. Supply `--skills "$bundle"` for an installed arm.

```sh
python3 seat.py --state "$state" --case "$case" --layer "$layer" \
  --surface sdk-js --task map --arm none --js-build "$public_js" \
  --prompt-file "$private_request" --fixture-network "$fixture_network"
```

Use the attempt ID printed by the seat and the observations paired with that deployment. The verifier keeps the observation file on the host. It builds the submitted workspace in a disposable directory, runs its declared start command on port 3000, drives two Chromium contexts and writes the aggregate result and private logs in the attempt directory. A nonzero exit indicates an incomplete or failed verification.

```sh
python3 map/replay.py "$state/runs/$attempt_id" \
  --source "$fixture_state/observations.json" --js-build "$public_js" \
  --network "$fixture_network" --mode styled
```

The styled mode expects the fixture's two requested colors, two legend meanings, an exact feature ID and exact inspection note. Use `--mode generic` for the original map request, which has no prescribed colors and accepts its original empty-note presentation. The position predictor uses the coordinate rule of [this fixture](../fixture.py). The verifier is scoped to this series of evaluation cases.

See the [protocol](PROTOCOL.md), [results](REPORT.md) and [aggregate counters](evidence.json).
