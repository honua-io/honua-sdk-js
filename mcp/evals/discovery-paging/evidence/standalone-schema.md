# Standalone MCP page-size description

The original standalone query refused an agent's request for 1,000 features on the deployment capped at 100. Explicitly loading the current skill on development had already reproduced the oversized request. The candidate changed only the description of `queryShapeFields.limit` in `mcp/src/neutral/query.ts` at JS revision `83502e99`. The candidate source SHA-256 was `b18753811d5f648bb021d837e279df026ad9aa80611f1617c9cfc1c30b7c6c3f`.

| Served `honua_query_features` input | Live `tools/list` description |
| --- | --- |
| Original | Max features to return (default 100, max 2000). |
| Candidate | Page size defaults to 100. A service can enforce a lower limit than the tool ceiling of 2000. Start with the default and advance offset by the number returned while exceededTransferLimit is true. |

Selection required fewer rejected page-size calls and either fewer total calls or fewer actual input tokens at exact fidelity. The ordinary request used the Estuary stations fixture. Current and candidate installed identical baseline skill files. The no-skill arm used the original server. The harness mounted the respective frozen JS build. A separate stdio client connected to each build and verified both descriptions through the live catalog.

| Arm | Exact IDs | Refused query calls | Total calls | Seconds | Input including cached | Cached input | Output |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| None | 144/144 | 1 | 6 | 42.237 | 160,568 | 132,992 | 884 |
| Current | 144/144 | 1 | 6 | 35.822 | 162,933 | 130,176 | 872 |
| Candidate | 144/144 | 1 | 6 | 49.859 | 136,928 | 112,768 | 790 |

All three agents requested 1,000 and recovered by making two successful paged requests. Neither installed arm read a skill body. The candidate missed the required reduction in refused queries. Selection ended there and the product retained its original schema. Selection cost was 127.918 session seconds, 460,429 input tokens including 375,936 cached, and 2,546 output tokens. Coordinator editing cost is unknown. [Per-attempt measurements](standalone-schema-selection.jsonl)

To replay, build the original MCP package, copy the frozen build as described in the [fixture instructions](../README.md), replace the single description with the candidate text above, and build and snapshot it separately. Use the `selection` fixture, the standalone surface, an independent private seat per arm and the original two-skill bundle for both installed arms. Pass the corresponding snapshot to `seat.py --js-build`.
