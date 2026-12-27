# Contributing to `honua-sdk-js`

**This repository does not accept code contributions from outside Honua Geo Inc.**
Pull requests from outside the organization are closed automatically, regardless
of the repository's license.

We welcome:

- Bug reports and feature requests through GitHub Issues.
- Interoperability reports with reproducible requests, responses, and version details.
- Private security reports to <security@honua.io>, following the
  [organization security policy](https://github.com/honua-io/.github/blob/main/SECURITY.md).
  Do not disclose vulnerabilities in public issues.

## Maintainer development guide

## What a feature PR should contain

A feature PR commits **only**:

- your **source** changes (`packages/*/src/`, `examples/`, `scripts/`, etc.);
- your **own tests** (unit, browser, format, or live server tests covering the change);
- **public API snapshot updates** (`config/public-api.v1.json`) via
  `node scripts/check-api.mjs --write` when intentionally changing public exports;
- **bundle-budget updates** (`scripts/measure-bundles.mjs`, `docs/bundle-sizes.md`,
  and `README.md`) when your change legitimately grows a shipped entrypoint.

### Local verification gates

Run `npm run verify` to execute the core workspace checks:

- `npm run build` — build `@honua/sdk` and `@honua/ui`
- `npm run typecheck` — `tsc -b --noEmit`
- `npm run check` — `biome check packages scripts`
- `npm test` — Vitest unit tests
- `node scripts/check-api.mjs` — public export signatures, retired terms, and coverage snapshot
- `npm run verify:cycles` — module cycle detection
- `npm run verify:hygiene` — hygiene, skills, wire-term, and export/script/workflow budgets
- `npm run verify:bundles` — gzip budgets in `scripts/measure-bundles.mjs`

Browser, format, live-server, and conformance suites are documented in
[`docs/sdk-validation.md`](./docs/sdk-validation.md).

### Bundle budgets

`npm run verify:bundles` (`scripts/measure-bundles.mjs`) enforces the gzip ceilings
for `@honua/sdk` root, `@honua/ui` root, their combined own code, and `@honua/ui/editor`.
If a change intentionally grows an entrypoint past budget, update the ceiling in
`scripts/measure-bundles.mjs` and keep `docs/bundle-sizes.md` and `README.md` in sync.

## Target every PR at `trunk`

**Open your PR against `trunk`, not against another PR's branch.** Stacked PRs
are discouraged here because GitHub makes their failure mode invisible: a PR
merged into a stack base that itself never merges is still reported **MERGED**,
with green CI and often a closed tracking issue, while its payload is simply not
in the product. That is not hypothetical — it cost
[#863](https://github.com/honua-io/honua-sdk-js/pull/863) here and three PRs
(~3,800 insertions) in `honua-server`; see #1317 and honua-server#3248.

If you cannot avoid stacking, you own the re-target: the moment the base PR
merges, change the stacked PR's base to `trunk` and rebase. Do not merge it into
a base branch that has already landed.

## Release-lineage and conformance gates

Reference for the release and conformance workflows. Read the entry before changing
the code or data it guards.

- **Contract conformance:** `node scripts/run-conformance.mjs <environment.json> <results.json>` — runs the shared conformance scenarios against a real server using the packed `@honua/sdk` and `@honua/ui` packages. See `docs/sdk-validation.md`.
- **Release pull requests:** on each trunk push `release-please.yml` compares trunk with the version in `.release-please-manifest.json`, the last one released, and updates the release pull request. That version needs a published `js-sdk-v<version>` release; the version in `package.json` does not, because trunk may already carry the next one. `release-please-config.json` lists every file that repeats the version: add a new one there. A `Release-As: <version>` commit footer sets the next version once.
- **Publication:** `publish-js-sdk.yml` publishes every workspace package, each under the version of the release: `scripts/pack-release.mjs <folder>` packs them and checks what the registry would refuse, `scripts/test-scaffolder.mjs <folder>` builds an application from each template of the packed `create-honua-app` with the packed SDK, and `scripts/publish-release.mjs <folder> --dry-run` rehearses the publication. CI runs the three on every pull request. In the workflow one job installs, tests and packs without an identity token, and a second job publishes the files of the first. The second job may ask npm for the right to publish, so it installs nothing. A new package needs an entry in `workspaces`, in `release-please-config.json` and in the attestation list of the workflow; a test compares them. npm lets a workflow publish only a package that exists and whose settings on npmjs.com name this repository, `publish-js-sdk.yml` and the environment `npm-publish` as its trusted publisher. An owner of the npm organisation sets that up once for each package, before its first release from here, and creates a missing package with a version that is lower than any release, because a release skips a version that npm already has. A publication stops before the first upload when a package is missing from npm; it cannot see the publisher settings.
- **Agent index (`llms.txt`):** both packages generate it when they are packed. After a release, or when the committed copy has a dead link, the job `Agent index` of `release-please.yml` opens a pull request with the generated one, unless an open one already has it. The job stays red while the copy has a dead link.
- **API and coverage snapshot:** `node scripts/check-api.mjs` validates exported names against `config/retired-terms.v1.json`, verifies `config/sdk-coverage.v1.json` and `config/protocol-certification.v1.json` package names/versions, and checks declaration hashes against `config/public-api.v1.json`.

## PR issue disposition footer (CI-enforced)

Every PR body must end with a contiguous block of disposition lines. The
required `PR Issue Disposition` check runs `scripts/check-pr-issue-disposition.mjs`
and **fails the PR** on any deviation, so get it right when you open the PR
rather than after a red check.

Each line is exactly one of:

```
Closes #N
Refs #N (explanation)
```

**Use `Closes` when every acceptance criterion on the issue is met.** Do not
downgrade finished work to `Refs` out of caution — a closed issue is the point
of the work, and leaving a satisfied issue open is its own kind of drift.

**Use `Refs` only when the issue genuinely still has open acceptance
criteria** after this PR merges, and say in the parenthetical what remains.
Typical honest reasons: the rest needs a live candidate server, published
registry bytes, a real release cut, a change in another repository, or a
blocking issue. If you are using `Refs`, you should be able to name the
specific unmet criterion.

The explanation is not free-form. It must:

- be 1–160 characters, trimmed, with no parentheses or newlines inside it;
- contain at least one progress marker — `S<number>`, `slice`, `partial`,
  `remain` / `remains` / `remaining`, `follow-up`, `blocked`, or `handoff`.

Further rules the validator enforces:

- The block may declare several issues (at most 20), one per line, with no
  issue repeated.
- No `Refs #N` may appear anywhere above the block — a stray one in the prose
  fails as `misplaced-reference`.
- No closing keyword tied to an issue (`close`/`closes`/`closed`,
  `fix`/`fixes`/`fixed`, `resolve`/`resolves`/`resolved` followed by `#N`) may
  appear above the block. Write neutral prose and keep closure intent only in
  the footer. "This does not close #123" fails; say "this PR is not sufficient
  on its own" instead.

Valid examples:

```
Closes #1421
```

```
Refs #1397 (server-discovered routing; family/view metadata remains, blocked on honua-server#3428)
Refs #1398 (proposal status client; draft enumeration remains, blocked on honua-server#3003)
```

Syntax-check a body before pushing instead of guessing at the grammar:

```bash
node --input-type=module -e '
import { parsePullRequestDisposition } from "./scripts/lib/pr-issue-disposition.mjs";
import { readFileSync } from "node:fs";
console.log(parsePullRequestDisposition(readFileSync("/tmp/body.md", "utf8")));'
```

This covers the footer grammar only. The required check calls
`validatePullRequestDisposition`, which additionally resolves each declared
issue against the GitHub API — so a footer that is syntactically perfect still
fails the gate when it names an issue that does not exist, is already closed,
lives in another repository, or is actually a pull request, or when GitHub does
not recognise a declared `Closes` reference. A clean parse means the grammar is
right, not that the PR will pass.

## Keeping a PR mergeable

- Trunk protection requires conversation resolution: every review thread must
  be resolved before merge. Judge automated review findings on the evidence —
  fix the real ones, and reject a false positive with concrete proof rather
  than making a no-op change to silence it.
- CI runs **trunk's** workflow against your branch. When a merged PR adds a new
  gate, older branches fail with `Missing script: "<name>"` until they merge
  trunk. Merge or rebase onto `origin/trunk` before diagnosing such a failure
  as a defect in your own work.
- A bundle ceiling lives in `scripts/measure-bundles.mjs`; keep
  `docs/bundle-sizes.md` and `README.md` in sync when updating a budget.

## Release metadata files

### `release/component-versions.json`

`release/component-versions.json` declares this package's contract and schema versions
(`honua.component-versions/v1`). The honua-release nightly resolver reads it at the published
source commit of the npm package and refuses `honua-sdk-js` when it is missing or invalid. Any PR
that bumps a contract version (`sdk-js-protocol-certification`) or a schema version (`sdk-coverage`)
must update this file in the same PR.

### `release/sdk-capability-baseline.json`

`release/sdk-capability-baseline.json` (`honua.sdk-capability-baseline/v1`, defined by honua-release `schemas/sdk-capability-baseline.v1.schema.json` and `docs/SDK-SERVER-BASELINE-RULE.md`) declares the honua-server capabilities this repository requires and the `minimumServerVersion` derived from them. The honua-release nightly resolver reads it at the source revision of published npm packages (`@honua/sdk`, `@honua/ui`), and refuses the component when it is missing or invalid. It takes effect only after a release-please publication contains it. Every required capability must be a key in honua-server `docs/gis/data/capability-keys.v1.json`, and `capabilities` must hold exactly one introduction entry per required capability. Add or remove a required capability in the same PR that starts or stops depending on it.

## Filing issues

When the user asks for a ticket, backlog item, epic, workstream, or GitHub issue:

- Create the issue with `gh issue create` in the owning repository. Do not leave the work only in chat or a temporary docs file unless the user explicitly asks for a draft.
- Search existing open and closed issues before filing to avoid duplicates.
- For work that primarily demonstrates or exercises the JavaScript SDK, skills, examples, or migration tooling, default to `honua-io/honua-sdk-js`.
- For work that spans the Honua platform, create an umbrella issue in the coordinating repo and child issues in implementation repos when the scope is concrete enough. If only one issue is requested, include an `Affected repos` section.
- Use existing labels when practical: `enhancement`, `area/sdk`, `area/server`, `area/infrastructure`, `phase/MVP`, `phase/Beta`, `priority/P*`, and `effort/*`.

### Specifica requirement format

Product backlog issues, epics, and cross-repo workstreams use the Specifica
format: requirement-first and traceable, not a loose idea note. Every
workstream must be in Specifica.

- Issue bodies marked as Specifica projections are generated from
  `honua-io/agent-delivery-spec`: edit the markdown there and resync rather
  than hand-editing GitHub, which gets overwritten.
- Otherwise create the issue directly from the canonical templates in
  `honua-io/agent-delivery-spec`: `templates/specifica-epic-issue.md` and
  `templates/specifica-feature-issue.md`. Never file workstreams, demo
  backlogs, platform contracts, or epics as free-form notes.
- Split a broad roadmap item into child Specifica feature issues before work
  starts; for app backlogs prefer one epic carrying the workstream context
  plus one child issue per sample application.
- The incident operations dashboard is realtime by default; never describe it
  as a static dashboard unless the user explicitly changes that requirement.

## Commit hygiene

Author commits as the repo owner (`Mike McDougall <mike@honua.io>`). Do not add
agent/tool attribution (`Co-Authored-By`, "Generated with …", emoji trailers).
