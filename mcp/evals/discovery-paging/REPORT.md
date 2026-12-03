# Discovery and paging results

The JavaScript `connect-data` change qualified on the pinned local deployment. All three arms returned every expected ID on both the untouched final case and the independent reproduction. The candidate reduced elapsed time and actual input/output tokens on each. These single runs per arm establish an observed cost improvement at equal fidelity. They do not establish a change in the underlying first-pass success rate.

| Fixture | Expected IDs | No skill, seconds | Current, seconds | Candidate, seconds | Current → candidate HTTP calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 135 | 49.060 | 45.091 | 34.696 | 37 → 7 |
| Validated selection | 144 | 56.574 | 56.330 | 31.303 | 26 → 7 |
| Untouched final | 150 | 56.168 | 61.438 | 32.919 | 27 → 8 |
| Independent reproduction | 162 | 52.725 | 64.201 | 50.664 | 38 → 7 |

| Case and arm | Input including cached | Cached input | Output | Agent tool calls |
| --- | ---: | ---: | ---: | ---: |
| Final, none | 204,837 | 167,936 | 1,626 | 12 |
| Final, current | 172,757 | 154,112 | 1,346 | 8 |
| Final, candidate | 77,373 | 66,176 | 1,018 | 4 |
| Independent, none | 204,811 | 170,496 | 1,272 | 9 |
| Independent, current | 236,171 | 197,376 | 1,542 | 10 |
| Independent, candidate | 62,581 | 53,120 | 1,064 | 3 |

The independent reviewer ran a new deployment, recomputed the expected IDs with a second implementation and challenged both graders with a dropped last page, count-only output, a same-length duplicate, a wrong distinct ID and a false claimed count. Both graders accepted reordered exact results. Both installed arms discovered the intended skill without a hint. The frozen skill SHA-256 is `043d36f7598c1ed32a027b87bf80ce23e5daff131b28eaf4aa855d7ca62ca25f`. [Independent results](evidence/reproduction-review.md)

The deterministic examples verified 135 of 135 IDs through native server MCP, standalone JS MCP in REST and gRPC-Web modes, its server proxy, and the JS, Python and .NET public SDKs. The .NET example followed 45 OGC pages. The Python release's first probe failed before making a request because its constructor differed from the source checkout. The revised example passed against each. [Reference measurements](evidence/references.json)

Fresh development sessions on native, standalone and proxy MCP each returned the exact IDs in all three arms. Native used three MCP calls throughout. Standalone used six and recovered from a request exceeding its limit; explicitly loading the intended skill did not eliminate that error. Current to candidate elapsed times were 24.386 to 27.832 seconds on native, 36.186 to 47.050 on standalone, and 32.086 to 29.994 on proxy. Each Python arm returned the exact IDs. One used the supported IDs-only public query. The map neighbor routed to `build-a-map-app` and its generated apps passed desktop and mobile pointer and visibility checks. [Map results](map/REPORT.md)

## Held-out paging across surfaces

All 18 ordinary final sessions returned the exact 150 IDs. Each row covers three fresh sessions on the same fixture. The fixed reference examples also exercise actual feature paging when an agent can answer using an IDs-only query.

| Surface | No skill, seconds | Original, seconds | JS candidate, seconds | Agent execution |
| --- | ---: | ---: | ---: | --- |
| Native MCP | 27.046 | 24.767 | 27.545 | Three tool calls per arm, including one feature query |
| Standalone JS MCP | 38.189 | 34.363 | 406.585 | Six calls per arm, including one refused query and two successful pages |
| JS proxy to server MCP | 32.265 | 31.050 | 46.153 | Three calls per arm, including one feature query |
| JavaScript SDK | 56.168 | 61.438 | 32.919 | Candidate used the paged stream |
| Python SDK | 55.137 | 50.280 | 43.548 | All three used public catalog discovery, feature pages and the IDs-only query |
| .NET SDK | 419.397 | 80.217 | 64.390 | All three used HTTP for initial catalog discovery and the public SDK for metadata and filtered IDs |

The installed MCP, Python and .NET arms recorded zero reads of the JS skill body. Their elapsed differences cannot be attributed to that procedure. Both standalone and .NET recorded runs lasting over 400 seconds; their elapsed times include the full successful session. The standalone tool returned a higher ceiling in its description than the configured service accepted. In a separate selection experiment the live catalog explicitly advised using the default page size. All three agents still requested 1,000, recovered and returned all 144 IDs. The wording change failed its selection criterion. [MCP ledger](evidence/mcp-paging-final.jsonl) · [SDK evidence](evidence/sdk-paging-final.md) · [Standalone schema experiment](evidence/standalone-schema.md)

Three earlier selection attempts failed the exact grader because the generated binding pointed at a different database schema from the seeded rows. These remain in the export as invalid-fixture attempts. The rerun used a working schema binding and a live preflight. The development export includes eleven earlier nonzero or incomplete runner attempts. A null measurement means unknown. HTTP calls and agent tool calls have separate denominators. Actual model action retries are unknown where telemetry cannot distinguish retry intent. Per-arm results are single observations using the CLI model alias and a shared infrastructure/cache service. The suite qualifies the specific two-page discovery workload; the SDK stream's default maximum page count also bounds its use on larger inventories.

[All workflow outcomes](WORKFLOWS.md) · [Attempt ledger](evidence/attempts.jsonl) · [Independent ledger](evidence/reproduction.jsonl) · [Inventory](INVENTORY.md) · [Optimization methods and cost](OPTIMIZATION.md) · [Reproduction instructions](README.md)
