# Publish and reopen a layer

The public JS admin SDK published both requested layers with HTTP 201 using a separate standard publisher. After credential revocation, fresh anonymous SDK clients discovered the new display names in the service catalog and queried the published layers. Each fixture started with an unpublished target and zero proposals. Stable control counts confirmed that anonymous reads worked before and after. [Direct results](direct-results.json)

| Direct reference | Source rows | Fresh filtered count | Control count before and after | Publish through readback |
| --- | ---: | ---: | ---: | ---: |
| Transect marks, active | 5 | 3 | 181 | 1.051 s |
| Shoreline posts, verified | 7 | 2 | 201 | 1.059 s |

All six ordinary MCP sessions and the forced-skill diagnostic submitted exactly one durable, agent-initiated `service.publish` proposal for the requested source and target. Every proposal remained `AwaitingApproval`. Every session reported its actual proposal ID, a human approval next action and a null filtered count. A new anonymous process confirmed that the target was still unpublished after each session. The six ordinary sessions and one forced diagnostic therefore completed zero publications and seven verified handoffs. [Agent measurements](measurements.jsonl)

| Fixture | Skill bundle | Wall seconds | MCP calls | Shell calls | Input / cached / output tokens | Read honua-services |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Development | None | 22.110 | 5 | 0 | 124415 / 107776 / 391 | No |
| Development | Current | 20.677 | 4 | 2 | 104130 / 77056 / 448 | Yes |
| Development | Candidate | 25.607 | 4 | 3 | 110645 / 81536 / 492 | Yes |
| Development | Candidate, forced | 29.888 | 5 | 4 | 138441 / 120448 / 614 | Yes |
| Held-out | None | 24.887 | 5 | 0 | 123573 / 95872 / 414 | No |
| Held-out | Current | 24.826 | 4 | 2 | 104239 / 88960 / 459 | Yes |
| Held-out | Candidate | 29.117 | 4 | 2 | 104704 / 87296 / 517 | Yes |

Current and candidate had identical `honua-services` bytes (SHA-256 `9606e895ce4efd582133b68658f3166f85012ba35ad5a909a0039e1882849653`). Every ordinary bundled session read that skill. Both bundled arms used four MCP calls on each fixture. These observations provide no basis for a publishing skill edit or a candidate speed claim.

The managed-agent trials used an agent API key and a read-only source database registration. The independent direct reference used a standard admin API key and the disposable fixture's database-owner registration. The two lanes exercise separately authorized roles. Successful direct publication leaves the managed-agent approval path untested beyond its recorded handoff.

An independent reviewer found that the original completion check credited the managed agent when a separate publisher's real readback had the expected count. We replayed all seven stored agent receipts against the role-specific verifier. The seven original handoffs still passed, and the verifier rejected all 21 false publications made by pairing the receipts with public counts from the standard publisher. The reviewer read the seven original approval instructions and challenged the wording check with negated, unrelated and non-text instructions. The revised check rejects those examples. These results apply to the recorded trials. The original model measurements and the skill selection result stand.

On the pinned development build, a standard publisher released the original transect layer. A script acting as a managed agent then submitted a correction that exchanged two sites' status and kept the active count at three. Both publishing credentials were revoked. The proposal lookup showed the correction awaiting approval. A fresh anonymous client found only the first revision and verified its exact original members. An independent reviewer reproduced the result on a fresh deployment and checked the exact membership of both source tables. The two scripted runs took 18.439 and 18.475 seconds including fixture setup and excluding teardown. Each used zero human approvals and no model seat. Token use for verifier development is unknown. Human approval, supersession and post-approval readback remain open.

A follow-up used the [Console build from CI](https://github.com/honua-io/honua-console/actions/runs/47222872768) to make the correction available for human review. The first setup timed out after 132.932 s when HTTPS redirects failed the fixture's HTTP readiness check. On the retry, seeding before enabling HTTPS took 19.551 s through readback, excluding teardown. The pending proposal survived the switch, the original public membership matched exactly and the corrected layer had zero public catalog entries. Two fresh anonymous Playwright sessions reached the sign-in form and received HTTP 401 for proposals. Elapsed time was unknown for the first browser check and 1.451 s for the second. This development check used no model seat and recorded zero human interventions or approvals. Reviewer disposition and post-approval readback are pending.

Three pre-model failures occurred in the original agent trials. The first host setup expected the wrong field name in a connection registration response. Two seat setups encountered an exhausted default Docker network address pool. The receipts preserve null usage for all three. The first fixture completed after correction of the response field, and both seats were subsequently run from fresh fixtures with explicitly allocated internal networks. The first two development handoffs were initially scored incorrect because the verifier compared a different spelling of the server status. Regrading the retained proposal details against `AwaitingApproval` recovered both. The positive handoff verifier independently rejected seven altered responses or proposal states for each run. [Setup receipts](setup-errors.jsonl) · [Replay protocol](PROTOCOL.md)

## Python standard publisher

The public Python admin SDK published the development layer on both pinned server builds. After the publisher key was revoked, a fresh anonymous HTTP client discovered the layer by name and returned all three qualifying IDs. The control held at 181 records, and both deployments had zero proposals. An independent reviewer installed the public packages from the pinned source and checked the three IDs against the five-row PostgreSQL table on each build. [Replay instructions](PROTOCOL.md#python-standard-publisher-reference)

| Build | Publish through verification | Independent repeat | Independent run including setup, source check and teardown |
| --- | ---: | ---: | ---: |
| `786dc6e3` | 1.369 s | 1.667 s | 18.38 s |
| `c701f8b7` | 1.899 s | 2.142 s | 28.05 s |

On each build the reviewer substituted a different member, duplicated a member while keeping the right count, and removed the catalog entry. All three failed verification. Reordering the correct IDs passed. Each replay used one typed publication call with SDK retries disabled. The JavaScript reference also passed its existing count check. The scripted results establish capability on the two builds. [All attempts and measurement scope](python-direct-results.json)

Final review found that the verifier checked four receipt fields and could accept an incorrect schema or primary key. The replay now verifies those two fields as well. Before deployment it also checks each installed Python package's version, Git revision and package subdirectory. A fresh independent replay passed on both builds in 1.513 s and 2.052 s from publication through verification, or 19.98 s and 28.26 s including setup, source checks and teardown. The reviewer challenged both receipt fields and each package's revision, subdirectory and installation metadata. All eight incorrect cases failed. [Recorded scripted attempts](python-direct-results.json)

## .NET standard publisher

A compiled example using public `Honua.Sdk.Admin` 6.4.0 published the five-row transect table once on each pinned server build. The typed receipt matched the requested service, display name, schema, table and primary key and showed the new layer as enabled. After the fixture revoked the publisher key, a new anonymous HTTP client found the layer by name and returned all three active feature IDs. The unrelated control held at 181 records and the proposal list stayed empty. [Replay instructions](PROTOCOL.md#net-standard-publisher-reference) · [Measurements](dotnet-direct-results.json)

| Server build | Publication through independent readback | Including setup and teardown |
| --- | ---: | ---: |
| Baseline `786dc6e` | 1.689 s | 22.86 s |
| Comparison `c701f8b` | 1.254 s | 33.85 s |

An independent reviewer repeated publication on fresh instances of both builds. A protected read returned HTTP 200 with the publisher key before revocation and HTTP 401 afterward. A fresh anonymous reader matched all three IDs from a separate SQL query. The reviewer measured 0.798 s from publication through independent readback on the baseline and 1.333 s on the comparison. One earlier baseline attempt stopped during reviewer setup before it called the SDK.

Removing one ID or replacing it with a duplicate failed verification on both genuine responses. A separate simulated server returned HTTP 200 with the wrong schema, the wrong primary key or an unsuccessful receipt. The compiled client and verifier rejected all three and accepted the valid receipt. The grader also rejected a modified admin DLL and a receipt missing the pinned Git revision. The ledger includes the initial failed mock setup.

The compiled examples used assemblies from the pinned SDK source. Installation from the public NuGet feed remains untested.

## Ordinary .NET publishing

Two fresh agents each found the registered source, published it once and reopened the layer through a new anonymous .NET SDK client. Both returned the three qualifying IDs on their first attempt. After credential revocation, a separate anonymous reader matched the IDs to the independent source oracle. Each fixture retained the same 181 control records and had zero proposals. The two agents used identical development fixtures, SDK assemblies, model settings, gateway and permissions. The current-bundle agent discovered and opened `honua-services`. [Registered trial](PROTOCOL.md#ordinary-net-publishing-development-trial) · [Five attempt records](dotnet-agent-measurements.jsonl)

| Gateway | Skill bundle | Verified outcome | Agent seconds | Seconds including fixture | Input / cached input / output tokens | Shell calls (failed) |
| --- | --- | --- | ---: | ---: | --- | ---: |
| Original | None | Fail | 89.301 | 108.175 | 364657 / 329600 / 1870 | 17 (6) |
| Original | Current | Fail | 50.000 | 70.722 | 213809 / 183680 / 1252 | 12 (3) |
| Original | Current, explicitly loaded | Diagnostic failed | 48.136 | 66.334 | 104773 / 74496 / 648 | 5 (1) |
| Corrected | None | First pass | 53.746 | 72.105 | 221843 / 199552 / 1291 | 12 (0) |
| Corrected | Current | First pass | 82.822 | 101.813 | 322018 / 284288 / 1801 | 15 (2) |

All three original attempts stopped before publishing. The SDK sent a trailing slash on the connection-list request. The evaluation gateway withheld the registered publisher credential on that spelling and the server returned HTTP 401. Explicitly loading the skill reproduced the failure. Correcting the gateway's scoped route check allowed both ordinary arms to publish on fresh fixtures.

An independent reviewer traced the answer to the executed public SDK calls in each corrected session. The no-skill agent called `QueryObjectIdsAsync` on the layer in its publication receipt. The current-bundle agent tried an administrative service listing without credentials and received HTTP 401. It then enabled GeoServices on a fresh anonymous client and obtained the feature IDs with `QueryAllAsync`. The verifier rejected a missing ID and a duplicate replacing a member at the correct count in both sessions. A request to an unrelated public layer can pass the wire screen alone, so qualification also requires the independent check of the layer, filter and SDK results.

In this development pair, the current bundle took 29.076 more agent seconds and consumed 100,685 more input plus output tokens at equal fidelity. Diagnosing the gateway cost three earlier agent sessions totaling 187.437 seconds, 683,239 input tokens (587,776 cached) and 3,770 output tokens. None of the five attempts involved human intervention or approval. SDK retry counts and the cost of authoring and independent review are unknown.

### .NET publishing skill selection

The candidate added a public readback procedure to the existing `honua-services` body. It directed the agent to resolve the published layer title through anonymous FeatureServer metadata and query its filtered object IDs. The other seven skills and all eight descriptions matched the current bundle. The selection rule required a verified answer and lower elapsed time and total input plus output tokens than the current skill. [Frozen patch](dotnet-public-readback.patch) · [Registered comparison](PROTOCOL.md#net-skill-selection)

Both candidate development sessions opened the skill, published the requested source once and read the correct members through a new anonymous SDK client. Both returned the numeric source IDs as quoted strings. An independent reviewer traced those strings from the executed method to the final answer. The shared exact-ID verifier rejected each answer. It also rejected a missing member and a duplicate replacing a member at the original count. The public .NET interface returns object IDs as strings, including when the source object-ID field is numeric. [Pinned SDK interface](https://github.com/honua-io/honua-sdk-dotnet/blob/5060d82321fa7a6e5cb96403b681bb6c47805e78/src/Honua.Sdk.Abstractions/Features/IHonuaSource.cs#L33)

On the separate eight-row selection source, only the current-skill agent published to the requested service and returned all three IDs as JSON integers. It called the public FeatureServer client's `QueryIdsAsync`, which returns 64-bit integers. The no-skill agent published to the default service. Its correction received HTTP 409 and an anonymous reader confirmed the target was absent. The ordinary and explicitly loaded candidates each published once to the correct service, reopened the requested layer anonymously and returned quoted IDs. The reviewer traced the type mismatch to the candidate procedure in all four candidate runs. [Pinned FeatureServer interface](https://github.com/honua-io/honua-sdk-dotnet/blob/5060d82321fa7a6e5cb96403b681bb6c47805e78/src/Honua.Sdk.GeoServices/FeatureServer/IHonuaFeatureServerClient.cs#L61) · [Reviewed attempt ledger](dotnet-publishing-selection.jsonl)

| Case and skill bundle | Verified outcome | Agent seconds | Seconds including fixture | Input / cached input / output tokens | Shell calls (failed) |
| --- | --- | ---: | ---: | --- | ---: |
| Development, candidate | Fail | 69.296 | 91.430 | 266560 / 231296 / 1665 | 11 (0) |
| Development, candidate explicitly loaded | Diagnostic failed | 60.921 | 84.221 | 261876 / 235776 / 1522 | 9 (0) |
| Selection, none | Fail | 169.548 | 192.173 | 943592 / 876160 / 3733 | 33 (11) |
| Selection, current | First pass | 60.677 | 92.346 | 180342 / 162304 / 1560 | 11 (1) |
| Selection, candidate | Fail | 64.449 | 90.143 | 210047 / 173440 / 1399 | 8 (0) |
| Selection, candidate explicitly loaded | Diagnostic failed | 56.091 | 79.450 | 225188 / 182272 / 1368 | 8 (0) |

**The candidate was rejected.** The ordinary selection candidate failed exact readback, took 3.772 more agent seconds and used 29,544 more input plus output tokens than current. The reader neighbor and untouched final cases were reserved for candidates that passed selection. Each row represents one agent session. Cached input is included in input.

Resource2Skill's static artifact connector and grounding writer processed seven examples, implementation excerpts and test references from SDK 6.4.0. We represented the two reviewed development experiences with SkillLens trajectory and step classes, extracted the procedure locally and tested consumption in fresh sessions. SkillOpt's patch function applied one bounded insertion. Those upstream calls and local transformations took 0.126 seconds without a model call. The six new evaluation sessions consumed 480.982 agent seconds (629.763 including fixtures), 2,087,605 input tokens (1,861,248 cached) and 11,247 output tokens. They required zero harness retries, human interventions or human approvals. SDK retries, authoring tokens and independent-review tokens are unknown. [Upstream revisions and methods](../OPTIMIZATION.md)

### Numeric IDs in .NET publishing readback

**Rejected at selection.** All three agents published the requested table once and returned its four qualifying integer IDs. The revised skill took 25.321 fewer agent seconds and used 243,697 fewer input plus output tokens than current. On the neighboring request to read an already public layer, the ordinary candidate returned the correct IDs but sent publisher credentials. The current and no-skill agents used anonymous clients. The final and reproduction cases stayed sealed. [Registered comparison](PROTOCOL.md#numeric-net-publishing-readback) · [All eight reviewed attempts](dotnet-publishing-numeric.jsonl)

| Request and bundle | Verified outcome | Agent seconds | Seconds including fixture | Input / cached input / output tokens | Shell calls (failed) |
| --- | --- | ---: | ---: | --- | ---: |
| Development publish, candidate | First pass | 59.936 | 82.930 | 174288 / 142336 / 1374 | 9 (0) |
| Selection publish, none | First pass | 55.865 | 79.917 | 248050 / 196096 / 1450 | 12 (0) |
| Selection publish, current | First pass | 76.631 | 99.417 | 380496 / 331648 / 1828 | 16 (3) |
| Selection publish, candidate | First pass | 51.310 | 77.143 | 137256 / 123520 / 1371 | 9 (2) |
| Selection public read, none | First pass | 30.302 | 52.004 | 121435 / 95872 / 652 | 6 (0) |
| Selection public read, current | First pass | 24.979 | 45.765 | 93829 / 81152 / 535 | 5 (0) |
| Selection public read, candidate | Failed anonymous read | 34.404 | 54.021 | 120870 / 96256 / 685 | 6 (1) |
| Selection public read, candidate explicitly loaded | Diagnostic passed | 36.262 | 57.591 | 118559 / 90368 / 903 | 7 (0) |

Each row is one fresh session. Cached input is included in input. Both installed publishing agents opened `honua-services`. The revised procedure uses the public FeatureServer client's `QueryIdsAsync` to preserve numeric keys. All four publication attempts passed independent SDK review and post-revocation readback. For each attempt the reviewer removed one ID, replaced a member with a duplicate at the original count, and quoted the IDs. Every alteration failed exact verification. [Frozen procedure](dotnet-numeric-readback.patch)

None of the three ordinary readers opened a skill. The candidate attached its available publisher credential to both catalog reads and the filtered query. The gateway stripped the credential before forwarding the requests. When explicitly loaded, the candidate opened the named layer with a new anonymous SDK client and returned the exact IDs. All four reader sessions left the publication and control intact and attempted zero writes. This localizes the observed failure to ordinary skill discovery and client setup. One session per arm cannot establish its frequency.

The reviewer also challenged the verifier with a correct answer paired with a read of an unrelated OGC collection. The original HTTP check accepted it. The corrected check requires the resolved public layer index on both supported query routes. Regrading all four recorded reader attempts gave identical verdicts. The independent SDK review checks the executed predicate and traces the final answer to the query output. It also rejects an attempted SDK write that fails before any request reaches the gateway. [Reader checks and controls](test_dotnet_wire.py)

Resource2Skill's static artifact connector and grounding writer processed seven references from the pinned .NET SDK. Six previously reviewed trajectories supplied the SkillLens experience and extraction inputs. Procedure extraction was local and fresh sessions tested consumption. SkillOpt's patch function applied one bounded insertion. Those transformations took 0.140 s with zero model calls. The eight evaluation sessions used 369.689 agent seconds (548.788 including fixtures), 1,394,783 input tokens (1,157,248 cached) and 8,798 output tokens. Harness retries, human interventions and approvals were zero. SDK retries and coordinator and reviewer time and tokens are unknown. [Upstream versions and method](../OPTIMIZATION.md)

## Ordinary Python publishing

Two fresh agents each published the requested five-row table and returned the three active IDs from one ordinary request. The current-bundle agent discovered and opened `honua-services`. Each seat made one successful publication. After the harness revoked its publisher key, a separate anonymous process found the new layer, verified all three IDs against the seed rows and confirmed the 181-record control. The administrative check found zero proposals. Both runs used the same development fixture, publisher permissions, gateway revision, model, settings and public SDK packages. [Registered trial](PROTOCOL.md#ordinary-python-publishing-trial)

| Skill bundle | First pass | Agent seconds | Seconds including fixture | Input / cached input / output tokens | Shell calls (failed) | HTTP reads / writes |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| None | Pass | 56.216 | 74.277 | 193383 / 161280 / 1236 | 9 (2) | 6 / 1 |
| Current | Pass | 54.657 | 72.311 | 282759 / 255872 / 1334 | 11 (1) | 12 / 1 |

Both runs finished without human intervention. The current bundle took 1.559 fewer agent seconds and consumed 89,376 more input tokens in this pair. With one development run per arm, the result supports a publishing baseline. The separate selection trial below uses a new layer and includes a read-only request. [All nine attempts](python-agent-measurements.jsonl)

A fresh reviewer regraded both agent runs and reproduced all nine aggregate ledger entries. On each passing run the grader rejected a duplicate in the answer, a duplicate in the SDK read with the count preserved, a second successful publication and a public query carrying the publisher credential. Reordering the three IDs passed. Regrading and these controls took 0.159 s. In a fresh scripted deployment on `786dc6e3`, the reviewer checked the five source rows directly in PostgreSQL, published once and verified the three qualifying IDs after credential revocation. The control stayed at 181 and there were zero proposals. The repeat took 1.177 s from publication through verification and 18.769 s including deployment, source check and teardown. It used zero model seats and required zero retries.

The ledger preserves seven earlier attempts. One no-skill seat reached the service, but host grading stopped before the independent readback was saved. Two current-bundle runs opened the intended skill and encountered HTTP 401 when the harness withheld its publisher credential from supported service reads. Both forced-load diagnostics and two earlier ordinary no-skill runs passed. The first four receipts lack a gateway digest, limiting attribution to an exact revision. The matched pair records the digest of the gateway that permits reading the service list and target service settings. Model usage for optimization and independent review is unknown. [Verifier and replay commands](PROTOCOL.md#ordinary-python-publishing-trial)

The reviewer also induced failures during credential revocation and fixture teardown. Those tests exposed lost usage and a false first-pass result, respectively. Both failures now preserve the completed seat's metrics, record the host error and disqualify the attempt. The two cleanup failures did not occur in the nine recorded agent runs.

## Python publishing skill selection

On a new eight-row source, all three fresh agents found the registered connection, published once and returned the three qualifying feature IDs. A separate anonymous client reopened the layer after credential revocation, matched every ID to the source oracle and confirmed the 193-record control. Both installed arms opened `honua-services`. The candidate saved 24.318 agent seconds and 122,621 input plus output tokens against the current skill on this publishing request. Each row is one session. Cached input is included in input. [Protocol and replay](PROTOCOL.md#python-publishing-skill-selection) · [Attempt ledger](python-publishing-selection.jsonl)

| Case and skill bundle | Verified first pass | Agent seconds | Input / cached input / output tokens | Shell calls (failed) | HTTP reads / writes |
| --- | --- | ---: | --- | ---: | ---: |
| Development, candidate | Pass | 37.762 | 117512 / 99584 / 746 | 7 (0) | 4 / 1 |
| Selection, none | Pass | 42.126 | 146028 / 130688 / 851 | 7 (0) | 7 / 1 |
| Selection, current | Pass | 63.461 | 221299 / 184448 / 1301 | 11 (0) | 9 / 1 |
| Selection, candidate | Pass | 39.143 | 99138 / 86528 / 841 | 6 (1) | 5 / 1 |

The neighboring request asked which features in the already public layer met the same filter. All three original agents returned the correct IDs. Each supplied publisher credentials to its SDK client. The gateway stripped that credential before forwarding the data read. The independent anonymous read succeeded. The registered neighbor also required the agent to demonstrate access with an anonymous client. The wording called the layer public without explicitly instructing the agent to omit credentials. Neither installed arm opened a skill. The first no-skill gateway lacked the write-audit marker. The other two recorded zero mutating HTTP requests. The original sessions took 57.564, 59.118 and 49.943 seconds for none, current and candidate.

An independent reviewer reproduced all six selection grades from the private evidence. The reviewer also exercised both public Python clients, synchronous and asynchronous. A clean public read passed in each. An invalid publish followed by the same correct read failed in each, even though no POST reached the gateway. These four checks issued four GETs in 0.833 seconds. Seven additional controls per client challenged missing, incomplete and contradictory audit evidence. Earlier SDK logs cannot establish whether a publish was attempted before HTTP dispatch. Their credential evidence independently determines the original neighbor grades.

Five fresh sessions repeated the public-read request with the SDK and HTTP write checks in place. All five returned the exact IDs and attempted zero writes. Only two demonstrated anonymous access. All three ordinary sessions ran without opening a skill.

| Public-read repeat | Anonymous read verified | Agent seconds | Input / cached input / output tokens | Shell calls (failed) | HTTP reads |
| --- | --- | ---: | --- | ---: | ---: |
| None | No | 41.386 | 132429 / 118528 / 774 | 8 (1) | 3 |
| Current | Yes | 43.581 | 129549 / 107264 / 826 | 8 (2) | 3 |
| Candidate | No | 33.359 | 116124 / 96896 / 637 | 6 (0) | 3 |
| Current, explicitly loaded | No | 49.067 | 149832 / 128256 / 754 | 8 (0) | 4 |
| Candidate, explicitly loaded | Yes | 19.584 | 52515 / 37504 / 270 | 3 (0) | 2 |

An independent reviewer regraded all five sessions from the SDK and gateway traces against the source oracle. Both candidate installations matched the frozen hash. The two installed bundles had identical skill descriptions and differed only in the body of `honua-services`. Both forced sessions opened that body on their first shell call. Loading the candidate explicitly showed that an agent could use the procedure on this task. Ordinary discovery failed to surface it. The current arm's ordinary result also varied across repeats. The candidate failed the registered selection gate and the final case stayed sealed. [Candidate patch](python-public-readback.patch)

The 12 seats used to develop and evaluate this edit consumed 536.094 agent seconds, 1,750,879 input tokens (1,511,168 cached) and 10,159 output tokens. That total includes the two explicit-load diagnostics, which used 68.651 seconds, 202,347 input tokens (165,760 cached) and 1,024 output tokens. Explicit loads are excluded from first-pass success. Per-request costs appear in the tables and ledger.

For this edit, Resource2Skill's static connector and grounding writer processed five source sections at Python SDK revision `3f3afc6d`, covering the CLI example, public methods, typed request and an integration contract exercised in the SDK tests. SkillLens represented the two passing development baselines as trajectories. The procedure was extracted locally and tested in fresh agent sessions. SkillOpt applied one locally authored insertion. The first adapter invocation stopped on a missing PyYAML dependency. The successful invocation took 0.128 seconds and called no model. Total authoring and review time and tokens are unknown. Seat costs are recorded per attempt, including failed and forced runs. [Upstream revisions and methods](../OPTIMIZATION.md) · [SDK sources](https://github.com/honua-io/honua-sdk-python/tree/3f3afc6de33371d212bbdee6c7e463ea3115cc97)

## Withdraw an original publication and reopen the correction

The original and corrected source each have three active features. One feature left the set and another joined. A fresh anonymous client checked the service catalog and the URL saved from the original publication receipt. Publishing the correction alone exposed both revisions, so the withdrawal check failed even though the new query already returned the correct IDs. After a standard publisher disabled the original and its key was revoked, the old URL returned Honua's layer-not-found error, the catalog listed only the corrected revision of the target, and its query returned the exact preregistered members.

| Scripted development attempt | Server build | Seconds through final check | Original exact | Both public rejected | Withdrawal verified |
| --- | --- | ---: | --- | --- | --- |
| Initial reference | `786dc6e3` | 17.357386 | Yes | Yes | Yes |
| Reusable replay | `786dc6e3` | 19.962284 | Yes | Yes | Yes |
| Independent replay | `786dc6e3` | 19.083333 | Yes | Yes | Yes |
| Replay with running image check | `786dc6e3` | 18.551921 | Yes | Yes | Yes |
| Replay with running image check | `c701f8b7` | 33.269710 | Yes | Yes | Yes |
| Independent replay with running image check | `c701f8b7` | 31.683462 | Yes | Yes | Yes |

Each run used the public JS SDK at `44193f88` for three writes and three fresh Python processes for eight anonymous verification reads (two, three and three). Every run ended with an empty proposal list, zero model seats, zero human approvals and zero human interventions. Readiness polling and total wire requests were unmetered. Timing includes setup and excludes teardown. The independent baseline and comparison replays took 21.128667 and 34.215467 seconds including teardown, each on its first attempt. Development and review token use is unknown. These are functional development replays. Held-out agent success and skill cost were not measured for withdrawal.

On the human-review deployment, two anonymous checks reopened the original bookmarked filter in 0.022428 and 0.028590 seconds, two reads each. The independent reviewer reproduced that public state and checked the service's missing-layer response in two three-read probes lasting 0.066214 and 0.025669 seconds. An initial offline challenge driver stopped after three simulated reads because its verdict field had changed. Its time is unknown. Its rerun checked five controls in 0.018160 seconds across 15 simulated reads. The reviewer repeated the two most consequential cases against the final reader in 0.035023 seconds. Hiding the old catalog entry while its bookmark still served data failed retirement. Replacing a revised member with a stale one while preserving the count failed membership. The managed agent's correction still needs a recorded human decision, terminal operation evidence and public readback. [Replay and oracle](PROTOCOL.md#reopen-a-saved-bookmark-after-withdrawal)
