# Procedure extraction and optimization cost

The frozen JS candidate adds one worked procedure to `connect-data`. The development agent with the original skill traversed service and layer metadata repeatedly. The inserted example matches the display title at the service level, resolves the requested field and object ID in one layer schema, orders the query by ID, and iterates the SDK stream.

| Method | What actually ran | Local adaptation |
| --- | --- | --- |
| Resource2Skill, commit `1d562f9` | `StaticArtifactConnector.acquire` collected five static artifacts and `append_groundings` recorded their provenance. | The candidate was synthesized from version-matched Honua code, guide, example and tests. The upstream orchestration and generation pipeline did not run. [Resource2Skill](https://github.com/microsoft/Resource2Skill/tree/1d562f932f65a7fe7ecfc40f946ad97b4b4dc866) |
| SkillLens, commit `471e833` | Created two validated `Trajectory` and `Step` experiences from the baseline/no-skill JS development runs. | Local extraction selected the repeated metadata and API inspection from these experiences. Consumption used fresh Codex sessions on three other fixture identities. The upstream LLM extraction and consumption services were unused. [SkillLens](https://github.com/microsoft/SkillLens/tree/471e833f4d507caf62f3ae00ac88ce335057bd49) |
| SkillOpt, commit `1729976` | `apply_patch_with_report` applied one bounded `insert_after` to the existing skill. | Selection compared a single frozen candidate to both baselines. The upstream training and search loops were unused. [SkillOpt](https://github.com/microsoft/SkillOpt/tree/1729976294d07511131d391063da5fce22353d60) |

The source checkout was `83502e99e70460efdebb5efb90091b9750308858`. Artifacts were `docs/guide.md` lines 743–778, `src/core/surfaces/feature-layer.ts` lines 116–145, `test/honua-surface.test.ts` lines 974–999, `src/cli/commands/catalog.ts` lines 1–100 and `src/core/types.ts` lines 1–65. Seven focused stream tests passed. The resource extracts and private trajectories remain outside source.

The successful acquisition/serialization/edit process took 0.1395 seconds. Two preceding dependency imports failed. The local edit process made zero model calls. The coordinator also read sources and synthesized the prose. Its attributable model tokens, elapsed time and monetary cost are unknown. Development, selection, final use and independent reproduction have separate per-attempt measurements. The entire goal includes unrelated coordination and infrastructure costs and is unsuitable as a per-use estimate. Model prices were unavailable.

## Cost of searching for the paging change

These sums cover the three JS paging arms together within each phase. Wall time is summed session time, including concurrent sessions where applicable. Cached input is included in input. Local setup, coordinator reasoning and separate workflow runs are excluded from these sums.

| Phase | Attempts | Session seconds | Input | Cached input | Output |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development comparison | 3 | 128.847 | 443,883 | 339,712 | 3,703 |
| Selection with defective fixture | 3 | 191.171 | 901,069 | 793,600 | 4,291 |
| Validated candidate selection | 3 | 144.207 | 429,933 | 362,240 | 3,567 |
| Incomplete JS paging seats | 2 | 22.967 | unknown | unknown | unknown |
| Untouched final evaluation | 3 | 150.525 | 454,967 | 388,224 | 3,990 |
| Independent evaluation | 3 | 167.590 | 503,563 | 420,992 | 3,878 |

Per-use candidate costs were 32.919 s and 77,373 input / 1,018 output tokens on final, and 50.664 s and 62,581 input / 1,064 output tokens on reproduction. The failed selection and incomplete sessions consumed optimization resources. Product use does not incur the three-arm comparison cost. [Attempt ledger](evidence/attempts.jsonl) · [Independent ledger](evidence/reproduction.jsonl)
