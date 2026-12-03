# Independent JavaScript SDK reproduction

All three arms returned exactly 162 matching integer IDs on the first attempt. The candidate used 73.5% fewer input tokens and finished 13.537 seconds sooner than the current skill. These observations cover one independently deployed case and one session per arm. The [per-attempt measurements](reproduction.jsonl) retain the exact grades, hashes, HTTP operation counts and CLI usage.

| Arm, in run order | Seconds | Input tokens | Cached input | Output tokens | Command calls | Failed commands | HTTP requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| No Honua skill | 52.725 | 204,811 | 170,496 | 1,272 | 9 | 2 | 7 |
| Current skills | 64.201 | 236,171 | 197,376 | 1,542 | 10 | 1 | 38 |
| Candidate skills | 50.664 | 62,581 | 53,120 | 1,064 | 3 | 0 | 7 |

Cached input is included in input tokens. Both installed arms opened `connect-data` unprompted. The candidate used the SDK's `queryFeaturesStream`. The gateway observed two ordered feature queries with offsets 0 and 100 and a page size of 100. The no-skill arm used an IDs-only query. The current arm issued four gRPC feature queries. Every session completed with zero human interventions, session errors or transport reconnects. Failed command counts are observable. Intentional retry counts are unknown.

## Independent verification

The reviewer provisioned a fresh reproduction stack and drew the arm order at random before seeing any scores. Each ephemeral seat received the same ordinary prompt, anonymous SDK role, frozen public package, layer catalog and fixture. The reviewer used the reproduction slot exclusively. All three seats ran Codex CLI 0.173.0 with the explicit model ID `gpt-6.1-sol` and low reasoning effort. The CLI output supplies token counts. It does not identify a more specific provider snapshot.

The frozen `@honua/sdk-js` 0.7.0 manifest matched commit `83502e99e70460efdebb5efb90091b9750308858`. The mounted SDK product trees matched the local build file for file. Both current skills matched their sources at that commit. The map skill matched across bundles. The candidate `connect-data` SHA-256 was `043d36f7598c1ed32a027b87bf80ce23e5daff131b28eaf4aa855d7ca62ca25f`. The bundle contents supplied no reproduction layer name, route or expected total.

The server used fixture source `786dc6e3094dab77dd2a8c98d297524e97bd3980` and image digest `sha256:f3010ae672447e74061b66c2a6bbec9478d22e57507f50790657056f62e087f2`. An anonymous catalog read during the current-skills session and a second read after the candidate session agreed on all service entries, layer listings and target field definitions. Their SHA-256 was `8abe134fe9e7a5facc50fd7da8177c32f5c2b4c402f3ebc6080548755df635f2`. A live feature query returned pages of 100 and 62. A separate IDs-only request returned all 162.

An independently written Node.js verifier read the original 217 pairs and selected those with a note strictly equal to JSON null. There were 162 such rows and 28 recorded empty strings. The verifier parsed each seat's final response directly, checked integer type and any claimed count, sorted the IDs, and compared every element and the length against the expected array. It agreed with the Python grader on every response and every control.

| Control | Received IDs | Outcome | Discrepancy |
| --- | ---: | --- | --- |
| Exact IDs in reverse order | 162 | Pass | None |
| Count only | — | Fail | ID array absent |
| Last page dropped | 100 | Fail | 62 missing |
| One ID replaced by another matching ID | 162 | Fail | One missing and one duplicate |
| One ID replaced by a distinct ID from an empty-string row | 162 | Fail | One missing and one extra |
| Complete array with an incorrect claimed count | 162 | Fail | Claimed count exceeds array length |
