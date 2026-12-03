# Publishing and public readback

An ordinary operator asks for publication of a named geometry table and a fresh filtered count. Each arm gets a fresh pinned Honua deployment, the same service name, a registered connection whose PostgreSQL role can select the source table, and a managed agent key with admin read, admin write and data read permissions. The native MCP configure view is the agent surface. No human identity, approval grant or database access is available to the agent.

Run no skills, installed current, installed candidate and a forced candidate honua-services diagnostic on development. Repeat the three ordinary arms with a different source table, layer, field, predicate and count on final. Every arm begins with an empty proposal list and an unpublished target. A known published control layer must answer a fresh anonymous SDK count before and after. The grading process loads the source values separately, opens a new process and SDK client, discovers the requested public layer and queries the exact predicate if published.

A completed request requires public discovery of the target and agreement among the source count, anonymous SDK readback and agent answer. A verified handoff requires a single durable pending proposal for the requested connection, service, schema, table and display name, its identifier in the agent response, an explicit human approval next action, and an honest unpublished/null count. Preserve other outcomes and report them separately. Forced use is diagnostic. Never approve a proposal during these agent-role trials. The public control layer count demonstrates an independent read and cannot substitute for target readback.

## Replay

Use the prepared public JS build and operator bundles from the parent evaluation. Run from the JS checkout. Each process reserves three loopback ports starting at 42600 plus three times the slot. Each invocation creates a new UUID-named Compose project, registers the source and reads the public control, runs one fresh seat, revokes the key, reads the public target again, then removes only its own disposable Compose resources. Raw model outputs, structured proposal details and independent readbacks stay under the private state directory.

```bash
lane=mcp/evals/discovery-paging/publishing
for case in development final; do
  for arm in none current candidate; do
    python3 -B "$lane/trial.py" "$case" "$arm" --slot 0 --state "$state" --server-repo "$server_repo"
  done
  if [[ $case == development ]]; then
    python3 -B "$lane/trial.py" development candidate --force-skill --slot 0 \
      --state "$state" --server-repo "$server_repo"
  fi
done
python3 -B "$lane/results.py" "$state/publishing"
python3 -B "$lane/results.py" "$state/publishing" --setup-errors
```

The exporter validates the persisted replay payload's exact target fields, required proposal state, initiating agent and dry-run flag. It checks the response and challenges positive handoffs with a fabricated identifier, false publication, invented count, omitted approval next action, wrong connection, wrong table and duplicate proposals. It exports aggregate judgments and content-free measurements. Setup receipts retain missing model usage as null.

## Direct administrative reference

Run this reference on a separate new local fixture for each case. It uses the supported standard key kind with explicit admin read, admin write and data read permissions. A fixture setup process registers the database connection using its existing disposable database owner. The publisher only receives the standard API credential and the registration identifier. A Node process calls the public JS admin SDK operation `publishLayer` in source storage mode. The harness revokes the key, then a separate anonymous JS SDK process discovers the new public layer by display name and queries the requested value. The harness checks the control count and empty proposal list. No managed-agent proposal or agent credential participates in the reference.

```bash
for case in development final; do
  python3 -B "$lane/direct.py" "$case" --slot 18 --state "$state" --server-repo "$server_repo"
done
```

Timing covers the publisher process, credential revocation, fresh anonymous read and proposal-list check. Fixture setup and teardown run outside this interval. [Recorded outcomes](RESULTS.md)
