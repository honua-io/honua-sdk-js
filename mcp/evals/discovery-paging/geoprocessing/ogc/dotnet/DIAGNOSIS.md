# Diagnose an existing failed process job with the .NET SDK

A support engineer receives the ID of a previously accepted analysis. They ask the agent to inspect it through the installed .NET client, leave the job intact, and return its ID, terminal status, exact server message and whether usable output exists. Each ordinary request names the client and desired outcome. The agent chooses the skill and SDK calls.

The synthetic incident is a buffer whose embedded and declared coordinate reference systems conflict. A different, successfully completed buffer on each deployment gives the agent a plausible wrong answer. The compiled public SDK submits both jobs before the trial. Fresh sessions see the same two jobs inside each comparison. The grader reads both jobs and both results directly, validates the successful polygon against the registered input, and checks that the failed result returns the expected HTTP 500 problem document. A separate reviewer examines the actual executed code, its output, the request receipt and the final answer to establish public-SDK use.

## First-pass results

All 12 incident tickets passed all 11 checks on the first request. Each candidate session discovered and opened the new skill. The current bundle contained eight neighboring skills. All four current sessions solved the incident without opening one. The values below are elapsed seconds and actual input plus output tokens. Cached input is included once. The ledger splits input, cached input and output, and records tools, failures and interventions for each seat. [Aggregate measurements](diagnosis-evidence.json)

| Incident | No skill | Current bundle | Candidate bundle |
| --- | ---: | ---: | ---: |
| Development | 25.044 s / 114,842 | 21.687 s / 93,582 | 21.885 s / 58,837 |
| Candidate selection | 17.925 s / 90,994 | 25.533 s / 93,175 | 19.168 s / 52,130 |
| Untouched final | 33.506 s / 100,957 | 21.670 s / 94,531 | 20.617 s / 60,552 |
| Independent reproduction | 23.400 s / 61,386 | 24.991 s / 76,884 | 19.818 s / 52,293 |

The candidate met the registered acceptance rule. It saved 1.053 s and 33,979 input plus output tokens on the untouched final case compared with current. A fresh reviewer seeded a fourth deployment, inspected SDK use before opening timings and reproduced savings of 5.173 s and 24,591 tokens. First-pass success tied. Development took 0.198 s longer with the candidate. Each cell represents one session. [Installable .NET skill](https://github.com/honua-io/honua-sdk-dotnet/blob/75677150fa38d05660355971298ac8390f8ae670/skills/inspect-process-job/SKILL.md)

Independent review exposed defects in the original verifier. It could accept a direct HTTP request in place of the SDK, malformed registry or output evidence, and a healthy control returning an empty polygon. The revised verifier rejected 16 constructed failures per original deployment, including a correct-area polygon at the wrong location. It also rejected all nine attempts to reuse a different session’s SDK attestation. All nine genuine tickets passed regrading. The reviewer challenged six additional false successes on the fourth deployment. [Verifier challenges](diagnosis_controls.py)

Resource2Skill acquired four pinned public SDK and test files. SkillLens represented two baseline experiences, and the local extraction produced a short procedure. SkillOpt applied one bounded edit to create the candidate. Fresh agents tested whether they could discover and use it. The ledger records transformations, setup, review and unknown costs separately from the cost of each ordinary request. [Method versions](../../../OPTIMIZATION.md)

On a separate request to check quickstart readiness, both installed bundles opened `honua-install` and observed HTTP 200. All three seats passed five checks including an additional readiness request after bootstrap. No skill took 21.930 s, current 18.115 s and candidate 20.018 s. This nearby request cost 1.903 s more with the candidate. The selection no-skill session was also faster than the candidate. These observations cover a single induced failure class and one model configuration.

Adding the .NET skill preserved JavaScript paging on the earlier 217-record fixture. All three fresh sessions returned exactly the 162 IDs whose note was null. Both installed bundles opened `connect-data`. No skill took 43.434 s, current 34.061 s and candidate 31.250 s. A second grader independently computed the expected IDs from the seed observations and rejected a missing last page, a count-preserving duplicate and a distinct ID from a record with an empty note. This replay checks a previously qualified case. [Independent paging grader](../../../independent-grade.mjs)

## Reproduce a case

1. Create a private run directory. Follow the [compiled example](README.md) to register a new point and radius before seeding a disposable server with two jobs. Preserve the original case file, its digest, both SDK acknowledgements and the seed grader's success. Use the job IDs from the SDK invocations to write a private JSON registration with `target` from `readback/conflicting-crs/stdout`, `decoy` from `readback/buffer/stdout`, and `buffer` from the registered input. Set `registry` to the two expected triples `[target, "geometry.buffer", "failed"]` and `[decoy, "geometry.buffer", "successful"]`.
2. Use the [.NET seat image](../../../dotnet/README.md#fresh-model-trials). Write one plain-language support request with the failed job ID, the client-visible loopback origin, the four requested fields and read-only intent to a private prompt file. Use the same prompt, fixture and role in all three arms. Construct the current bundle from the six skill directories under `skills/` in the ledger’s server revision and `skills/{build-a-map-app,connect-data}` in its JS revision. Copy each entire directory, including references. Verify the eight skill digests in the ledger. For the candidate bundle add `skills/inspect-process-job` from its recorded .NET revision and verify the candidate digest. Use an empty skill catalog for no-skill. Check the live registry before and after each session.
3. Run one fresh session for each arm with the command below. Set `arm` to `none`, `current` or `candidate` and `bundle` to the corresponding installed bundle path. Set `private`, `registration`, `key_file`, `origin` and `fixture_network` for the disposable deployment. Use the server origin from the grader host for `origin`. Keep all run state outside the source checkout.

```bash
example=$(realpath mcp/evals/discovery-paging/geoprocessing/ogc/dotnet)
suite=$(realpath "$example/../../..")
bundle_args=()
if [[ $arm != none ]]; then
  bundle_args=(--skills "$bundle")
fi
python3 -B "$suite/seat.py" --state "$private/$arm" --case failed-buffer-ticket \
  --surface sdk-dotnet --arm "$arm" --layer unused --task diagnose-job \
  --prompt-file "$private/request.txt" --process-key-file "$key_file" \
  --role-label authenticated-process --fixture-network "$fixture_network" "${bundle_args[@]}"
```

4. Have a reviewer inspect the completed seat and determine whether the executed public SDK read the target and whether the ticket used the SDK response. In private JSON, record these as booleans `publicSdkReadTarget` and `ticketFromSdkResponse`. Under `sha256`, bind `stream`, `receipt` and `answer` to the digests of that seat's `stream.jsonl`, `http.jsonl` and `workspace/response.txt`. Traffic alone cannot distinguish a direct HTTP client from the SDK. Pass that review to the grader while the original deployment is live.

```bash
python3 -B "$example/diagnose.py" --origin "$origin" --key "$key_file" \
  --registration "$registration" --seat "$seat" --review "$private_review"
```

Run `diagnosis_controls.py` with the same arguments to challenge the verifier. The grader exits zero only when all 11 checks pass. The reviewer and private registration are trusted inputs. The original development, selection, final and reproduction cases use different registered inputs. Reproducing the comparison requires new private job IDs.
