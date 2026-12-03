# Python and .NET SDK held-out paging controls

**All six first passes returned the exact 150 IDs.** Each had zero missing IDs, extra IDs and duplicates. No forced-skill retry was needed. HTTP counts exclude the seat readiness probe and include redirects. Input tokens include cached input.

| Public SDK | Frozen skill arm | Seconds | HTTP requests | Agent commands | Failed commands | Input tokens | Cached input | Output tokens |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Python 0.5.1 | None | 55.137 | 9 | 7 | 0 | 116,077 | 88,320 | 1,165 |
| Python 0.5.1 | Original | 50.280 | 9 | 8 | 1 | 141,777 | 112,000 | 1,221 |
| Python 0.5.1 | Accepted JS procedure | 43.548 | 10 | 6 | 0 | 125,319 | 94,848 | 1,106 |
| .NET 6.4.0 | None | 419.397 | 10 | 13 | 3 | 262,086 | 209,280 | 1,932 |
| .NET 6.4.0 | Original | 80.217 | 11 | 13 | 4 | 273,219 | 233,856 | 1,721 |
| .NET 6.4.0 | Accepted JS procedure | 64.390 | 12 | 12 | 1 | 233,153 | 191,360 | 1,589 |

Each of six fresh agents received the existing final Headwater monitors request. The private verifier derived 150 missing-note IDs from 201 source observations, preserving the distinction between null and a recorded empty string. It accepted the exact IDs and rejected the count alone, the dropped final page and a same-length duplicate substitution. The final fixture was held out from development. It had previously been exercised by JavaScript agents. These were new sessions on the same fixture.

The unhinted prompt SHA-256 was `fe7b3e4aa69366ef1d7ed749c3f367b23b2cb3a91493e0ce0ec16a40b2ac7f95`. A one-line workspace instruction named the assigned public SDK. Agents received no assembly launcher, documentation path, discovery method, paging method or field identifier in those instructions. The anonymous service and installed product artifacts were available. No fixture, reference solution, verifier, other session or source checkout was mounted into the seats. Each installed arm carried exactly two skill files, with the same `build-a-map-app` file. Full file hashes, pinned runtime image IDs and public SDK versions or revisions appear per attempt in the [ledger](sdk-paging-final.jsonl).

The three Python agents used the public `list_services` API. Each also probed the HTTP landing page directly. Current and no-skill inspected service metadata through `feature_server(...).metadata()` and issued two filtered offset page requests. Candidate inspected metadata with the public `stream_request` method and issued three unfiltered offset page requests. All three also used an SDK IDs-only query with the server-side null predicate. The shared grade establishes complete IDs. The wire evidence records both paging and IDs-only calls, so the final ID list alone cannot establish which response the agent used.

All three .NET agents used HTTP directly to bootstrap the service catalog. They then called the public `GetServiceInfoAsync`, `GetLayerInfoAsync` and `QueryIdsAsync` APIs. Candidate also used `QueryCountAsync`. The successful ID queries on all three seats returned complete filtered ID arrays in one response each. No .NET agent requested a feature page. The no-skill run took 419.397 seconds and recorded zero session errors or reconnects. Telemetry does not establish the reason for that duration.

Neither installed arm on either surface recorded a read of either skill body. The `connect-data` descriptions explicitly target TypeScript and Node. Candidate and current elapsed times differed by 6.732 seconds on Python and 15.827 seconds on .NET, with candidate finishing sooner in each pair. Candidate used one more HTTP request on each surface. One observation per arm, concurrent runs, shared caches and zero observed skill reads prevent assigning these cost differences to the procedure text.

## Replay

Use the [fixture and Python seat instructions](../README.md) and [fleet-built .NET seat](../dotnet/README.md). Set `final_fixture` to the existing final fixture's private directory, `private` to a fresh private result directory and `bundles` to the directory holding the frozen `current-bundle` and `candidate-bundle`. From the JS repository root, run the live fixture check before starting the seats.

```bash
umask 077
evaldir=mcp/evals/discovery-paging
python3 "$evaldir/fixture.py" check --state "$final_fixture" --case final --slot final \
  --server-repo "$server_repo"
for surface in sdk-python sdk-dotnet; do
  for arm in none current candidate; do
    skill_args=()
    if [[ $arm != none ]]; then skill_args=(--skills "$bundles/$arm-bundle"); fi
    python3 "$evaldir/seat.py" --state "$private" --case final --surface "$surface" \
      --arm "$arm" "${skill_args[@]}" --minimal-sdk-policy --layer 'Headwater monitors' \
      --fixture-network honua-skill-paging-final_default --source "$final_fixture/observations.json" &
  done
done
wait
python3 "$evaldir/measurements.py" "$private/runs"
```

The recorded six trials started concurrently. Each used the same CLI model alias, low reasoning effort, 600-second limit, anonymous service, network policy and fixture. Compare arms within each SDK. The public ID response and recorded skill-file reads are independently observable. A correct answer can use feature paging, an IDs-only operation, or local filtering after enumerating feature pages. Tool failures and transport reconnects are counted separately. Model retry intent is unknown.
