# Honua MCP Evals — Leaderboard

_Generated 2026-11-30T20:02:37.080Z from 3 eval + 29 certification run artifact(s) in [`runs/`](./runs)._

Every row is reproducible: each source artifact records its target surface, negotiated protocol version, tool count, auth mode, and the git SHA of the suite that produced it. All model calls run through AWS Bedrock; the deterministic control makes no model calls and is the CI gate.

## Latest scheduled certification

**Verdict: ❌ FAIL** (2026-11-30, pinned candidate live honua /mcp (http://localhost:8080/mcp), auth `api-key`, 0 failure(s), 1 blocked contract(s). Source: [`runs/2026-11-30/cert-candidate.json`](./runs/2026-11-30/cert-candidate.json).)

> The cross-model rows below are history (latest eval run 2026-07-07). They are not a current verdict.

## Cross-model leaderboard

| Model | Vendor | Corpus | Surface | Pass rate | Passed | Clarify | Edit | Date | Suite SHA |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| `deterministic _(control)_` | deterministic | operator | https://demo.honua.io/mcp | 100% | 8/8 | 0% | 13% | 2026-07-05 | `—` |
| `us.anthropic.claude-opus-4-6-v1` | bedrock | operator | https://demo.honua.io/mcp | 100% | 8/8 | 0% | 13% | 2026-07-05 | `—` |
| `us.anthropic.claude-sonnet-4-5-20250929-v1:0` | bedrock | operator | https://demo.honua.io/mcp | 100% | 8/8 | 0% | 13% | 2026-07-07 | `a09735af87` |
| `us.amazon.nova-2-lite-v1:0` | bedrock | operator | https://demo.honua.io/mcp | 63% | 5/8 | 25% | 25% | 2026-07-05 | `—` |

## Per-scenario breakdown

Legend: ✅ pass · ❌ fail · ❓ clarified · ⚠️ error · · not run

### operator — 2026-07-05 (https://demo.honua.io/mcp)

| Scenario | deterministic | us.amazon.nova-2-lite-v1:0 | us.anthropic.claude-opus-4-6-v1 | us.anthropic.claude-sonnet-4-5-20250929-v1:0 |
| --- | :--: | :--: | :--: | :--: |
| `operator-clarify-loop` | ✅ | ✅ | ✅ | ✅ |
| `operator-discover-then-query` | ✅ | ✅ | ✅ | ✅ |
| `operator-dry-run` | ✅ | ❓ | ✅ | ✅ |
| `operator-geocode-gap` | ✅ | ✅ | ✅ | ✅ |
| `operator-ground-intent` | ✅ | ❓ | ✅ | ✅ |
| `operator-list-layers` | ✅ | ✅ | ✅ | ✅ |
| `operator-plan-validate` | ✅ | ⚠️ | ✅ | ✅ |
| `operator-validate-package` | ✅ | ✅ | ✅ | ✅ |

## Certification runs

| Surface | Mode | Tools | Conformant | Contracts | Skipped | Result | Date | Suite SHA |
| --- | --- | ---: | ---: | ---: | ---: | :---: | --- | --- |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 15 | 15/15 | 2/3 | 0 | ❌ fail | 2026-07-05 | `—` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 20 | 20/20 | 11/13 | 5 | ❌ fail | 2026-07-06 | `60dc440910` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 20 | 20/20 | 11/13 | 5 | ❌ fail | 2026-07-07 | `a09735af87` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 47 | 25/25 | 2/3 | 6 | ❌ fail | 2026-08-18 | `9dd5a707e2` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 10 | 3/3 | 1/1 | 8 | ❌ fail | 2026-08-18 | `9dd5a707e2` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-08-24 | `53a1383255` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 10 | 3/3 | 1/1 | 8 | ❌ fail | 2026-08-24 | `53a1383255` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-08-31 | `0c9bdb7ec0` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-08-31 | `0c9bdb7ec0` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-09-07 | `f71188599a` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-09-07 | `f71188599a` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-09-14 | `35fbf6a855` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-09-14 | `35fbf6a855` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-09-21 | `c3c34290e4` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-09-21 | `c3c34290e4` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-09-28 | `6249ac8de3` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-09-28 | `6249ac8de3` |
| live honua /mcp (https://demo.honua.io/mcp) | `remote` | 52 | 25/25 | 3/4 | 5 | ❌ fail | 2026-10-05 | `73bdd0e8f7` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 8 | ❌ fail | 2026-10-05 | `73bdd0e8f7` |
| live honua /mcp (http://localhost:8080/mcp) | `remote` | 12 | 9/9 | 13/13 | 6 | ❌ fail | 2026-11-02 | `c8715bcc9e` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 9 | ✅ pass | 2026-11-02 | `c8715bcc9e` |
| live honua /mcp (http://localhost:8080/mcp) | `remote` | 12 | 9/9 | 13/13 | 6 | ❌ fail | 2026-11-16 | `0caf8a8d00` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 9 | ✅ pass | 2026-11-16 | `0caf8a8d00` |
| live honua /mcp (http://localhost:8080/mcp) | `remote` | 12 | 9/9 | 13/13 | 6 | ❌ fail | 2026-11-21 | `7325752d2d` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 9 | ✅ pass | 2026-11-21 | `7325752d2d` |
| live honua /mcp (http://localhost:8080/mcp) | `remote` | 12 | 9/9 | 13/13 | 6 | ❌ fail | 2026-11-23 | `d0597dbe59` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 9 | ✅ pass | 2026-11-23 | `d0597dbe59` |
| live honua /mcp (http://localhost:8080/mcp) | `remote` | 12 | 9/9 | 13/13 | 6 | ❌ fail | 2026-11-30 | `c43bcdd0d1` |
| honua-mcp standalone → https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis (live public FeatureServer, no Honua surfaces) | `standalone` | 11 | 3/3 | 1/1 | 9 | ✅ pass | 2026-11-30 | `c43bcdd0d1` |

