# honua-sdk-js: agent instructions

`@honua/sdk` + `@honua/ui`: lean TypeScript GIS SDK and composable web-component kit over Honua REST, OGC API, STAC, GeoParquet, PMTiles, COG, Zarr, OData, and gRPC-Web, backed by MapLibre GL and optional deck.gl overlays.
Capability gaps throw `HonuaCapabilityNotSupportedError`; never return empty data instead.
Agent enablement is provided via compile-gated `skills/` and the `honua-skills` CLI in `@honua/sdk` (no app-building MCP package; ADR-0081).

## Commands
```bash
nvm use && npm ci                   # Node from .nvmrc; always npm ci
npm run build                       # build @honua/sdk and @honua/ui
npm run typecheck                   # tsc -b --noEmit
npm run check                       # Biome lint+format across packages/ and scripts/ (fix: npm run check:fix)
npm test                            # vitest unit suite
npm run test:browser                # builds first; Playwright Chromium smoke suite
npm run test:formats                # builds first; real GeoParquet/FlatGeobuf/PMTiles/COG checks
npm run test:planted-bugs           # builds first; planted-bug verification suite
npm run test:live                   # needs a running server, see docs/sdk-validation.md
npm run verify:bundles              # enforce gzip budgets in scripts/measure-bundles.mjs
npm run verify:cycles               # check for module import cycles
npm run verify:hygiene              # check docs, skills, wire terms, and budgets
node scripts/check-api.mjs          # verify public exports, retired terms, and coverage snapshot
npx --package @honua/sdk honua-skills list  # list bundled compile-gated skills
npm run verify                      # run build, typecheck, check, test, check-api, cycles, hygiene, bundles
```
CI (`.github/workflows/ci.yml`) runs many more gates; run the one named in a failure, not the
whole workflow. For live-server, browser, format, and conformance validation, read
`docs/sdk-validation.md`.

## Code rules
- ESM + `NodeNext` + `verbatimModuleSyntax`: explicit file extensions; `import type` for
  type-only imports.
- Dead code fails the build (Biome `noUnused*`, tsc `noUnusedLocals`). Fix it;
  prefix a deliberately unused binding with `_`; use `// biome-ignore lint/correctness/...: <reason>`
  only when the declaration is load-bearing (a published generic arity). Do not enable tsc
  `noUnusedParameters`.
- `npm run check` runs `biome check packages scripts`.
- release-please owns versions and `CHANGELOG.md`; never edit them by hand.
- Vocabulary: exported names, docs and error messages use the Honua vocabulary (honua-server
  `docs/concepts/domain/README.md`, shared policy `config/retired-terms.v1.json`).
  `node scripts/check-api.mjs` fails on a public export carrying a retired term. Rename outright,
  as a breaking change (`!` commit): no deprecated aliases, re-exports or shims for the old name.
  Leave server wire fields, error codes and format ids unchanged.
- Modernizing legacy imperative map apps: follow `skills/migrate-a-map-app/SKILL.md` (requirements-first native Honua v1 architecture).

## Before you change...
- **Contract or schema versions** (for example `sdk-coverage` or `sdk-js-protocol-certification`):
  update `release/component-versions.json` in the same PR.
- **Required server capabilities**: update `release/sdk-capability-baseline.json` in the same PR.
  Both files: CONTRIBUTING.md "Release metadata files".
- **A size ceiling**: update `scripts/measure-bundles.mjs` (and `docs/bundle-sizes.md` / `README.md`
  to match).
- **Package layout or entrypoints**: update `packages/*/package.json`, run `npm run verify`, and
  update `config/public-api.v1.json` via `node scripts/check-api.mjs --write` when intentionally
  changing public exports. Scaffold: `packages/create-honua-app/README.md`.

## Issues and PRs
- The required `PR Issue Disposition` check (`scripts/check-pr-issue-disposition.mjs`) fails a PR
  whose body does not end with the footer block, or has a `Refs #N` or closing keyword above it.
  `Refs` explanations need a progress marker (`slice`, `remains`, `follow-up`, `blocked`, ...).
  Grammar and a local parse command: CONTRIBUTING.md "PR issue disposition footer".
- Resolve every review thread; reject a false positive with evidence, not a no-op change.
- A `Missing script` failure means your branch predates a new gate: merge `origin/trunk` first.
- File SDK, skills, examples and migration-tool work here; backlog items use the Specifica
  templates in `honua-io/agent-delivery-spec`. Labels and format: CONTRIBUTING.md "Filing issues".

## Review guidelines
Reviews (people, Codex, Claude) judge the lines a PR adds or changes by Robert C. Martin's *Clean Code*
and cite smell codes ([rubric](https://github.com/honua-io/.github/blob/main/clean-code/RUBRIC.md)). The
`Clean code` PR check enforces what a tool can decide; `quality-exception: <reason>` in the PR body is logged.

BLOCKING:
- G5 duplication: search first; reuse or consolidate, never copy a handler, parser or validator.
- C1 history, ticket/PR refs or reviewer notes in code; C2-C4 obsolete, redundant or rambling comments;
  C5 commented-out code. Comment only what the code cannot say.
- XML doc comments (`///`) in application code; published SDKs keep at most a one-line `<summary>`
  on public members.
- N1 names that hide intent; F1 more than 3 parameters; F2 output arguments; F3 boolean flag arguments.
- Over budget with no reason in the PR: functions ~40 lines or 2 nesting levels; classes, files ~400 lines.

WARNING: the rubric's other smells (N2-N7, G6-G36, T1-T9), e.g. G25 magic numbers or G12
single-implementation interfaces.

<!-- fleet:begin v3 sha256=2c5c9896ef56430ddcee7221072ff5685b96d73f4c51561e4862a1a965218242 -->
## Fleet rules (all Honua repos)

Generated from the org fleet-rules source; do not edit this block. Start with org skill `honua-system-map`.

1. Author commits as the repository owner's configured git identity. No AI attribution in commits or PR bodies.
2. Use a separate worktree per task, off the default branch, on durable disk. Include current trunk before opening a PR. No shared-checkout edits or git stash; preserve work with commits.
3. Run .NET builds and tests only through the approved remote build-host shims. Never fall back to a local build. See org skill `honua-build-host`.
4. Commit and push completed work; keep existing branches, commits and worktrees until their retention rules permit cleanup.
5. Claim work before starting, reread the issue and current lane rulings, and release the claim after completion. See org skill `honua-dev-loop`.
6. Reserve PR capacity and bundle at least three issues, a plan row, or a permitted single-work reason. Current caps and exceptions come from current lane rulings.
7. Target the default branch with the repository's PR template and conventional title. Never force-push or use an admin merge.
8. Run pre-PR checks, obtain one independent review of the final head, and resolve every review thread. Merge on green required checks; arm auto-merge where enforced checks support it. See org skill `honua-pr-flow`.
9. Read failed required-check logs and fix in one push. For red trunk, fix forward or revert within the repository's current ruling deadline; see org skills `honua-red-pr` and `honua-trunk-red`.
10. Never commit secrets, deployment identifiers, private repository names or infrastructure details. Security findings belong in the private tracker. Archived repos get no issues or PRs; public instructions name org skills only.
<!-- fleet:end -->
