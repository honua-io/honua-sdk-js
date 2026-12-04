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
