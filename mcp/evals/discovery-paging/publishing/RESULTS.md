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

## Ordinary Python publishing

Two fresh agents each published the requested five-row table and returned the three active IDs from one ordinary request. The current-bundle agent discovered and opened `honua-services`. Each seat made one successful publication. After the harness revoked its publisher key, a separate anonymous process found the new layer, verified all three IDs against the seed rows and confirmed the 181-record control. The administrative check found zero proposals. Both runs used the same development fixture, publisher permissions, gateway revision, model, settings and public SDK packages. [Registered trial](PROTOCOL.md#ordinary-python-publishing-trial)

| Skill bundle | First pass | Agent seconds | Seconds including fixture | Input / cached input / output tokens | Shell calls (failed) | HTTP reads / writes |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| None | Pass | 56.216 | 74.277 | 193383 / 161280 / 1236 | 9 (2) | 6 / 1 |
| Current | Pass | 54.657 | 72.311 | 282759 / 255872 / 1334 | 11 (1) | 12 / 1 |

Both runs finished without human intervention. The current bundle took 1.559 fewer agent seconds and consumed 89,376 more input tokens in this pair. With one development run per arm, the result supports a publishing baseline. Candidate selection, the routing neighbor and held-out Python agent performance remain open. [All nine attempts](python-agent-measurements.jsonl)

A fresh reviewer regraded both agent runs and reproduced all nine aggregate ledger entries. On each passing run the grader rejected a duplicate in the answer, a duplicate in the SDK read with the count preserved, a second successful publication and a public query carrying the publisher credential. Reordering the three IDs passed. Regrading and these controls took 0.159 s. In a fresh scripted deployment on `786dc6e3`, the reviewer checked the five source rows directly in PostgreSQL, published once and verified the three qualifying IDs after credential revocation. The control stayed at 181 and there were zero proposals. The repeat took 1.177 s from publication through verification and 18.769 s including deployment, source check and teardown. It used zero model seats and required zero retries.

The ledger preserves seven earlier attempts. One no-skill seat reached the service, but host grading stopped before the independent readback was saved. Two current-bundle runs opened the intended skill and encountered HTTP 401 when the harness withheld its publisher credential from supported service reads. Both forced-load diagnostics and two earlier ordinary no-skill runs passed. The first four receipts lack a gateway digest, limiting attribution to an exact revision. The matched pair records the digest of the gateway that permits reading the service list and target service settings. Model usage for optimization and independent review is unknown. [Verifier and replay commands](PROTOCOL.md#ordinary-python-publishing-trial)

The reviewer also induced failures during credential revocation and fixture teardown. Those tests exposed lost usage and a false first-pass result, respectively. Both failures now preserve the completed seat's metrics, record the host error and disqualify the attempt. The two cleanup failures did not occur in the nine recorded agent runs.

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
