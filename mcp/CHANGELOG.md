# Changelog

## [0.8.2](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.8.1...mcp-server-v0.8.2) (2026-12-11)


### Bug Fixes

* **mcp:** advance reviewed SDK peer bridge to 0.7 and 0.8 ([#3019](https://github.com/honua-io/honua-sdk-js/issues/3019)) ([bc54bd8](https://github.com/honua-io/honua-sdk-js/commit/bc54bd8a16c334634c89b7bb3de9159dae06fe38))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.9.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.7.0 || ^0.8.0 to ^0.9.0

## [0.8.1](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.8.0...mcp-server-v0.8.1) (2026-12-07)


### Bug Fixes

* **control-plane:** replace overwriteExisting with LoadMode and map 409 import.target_exists ([#3004](https://github.com/honua-io/honua-sdk-js/issues/3004)) ([1b899dd](https://github.com/honua-io/honua-sdk-js/commit/1b899dd91b3a28bd9436cd9b8b0ba0cd42596c8b))
* max-only class breaks, WebMap scale ranges, truncated server figures, MCP page certification, NL integer arguments, accessibility shard ([#3001](https://github.com/honua-io/honua-sdk-js/issues/3001)) ([d67de9a](https://github.com/honua-io/honua-sdk-js/commit/d67de9ac429ec9b8ab60f0b17c25ff2d2c931cd5)), closes [#2962](https://github.com/honua-io/honua-sdk-js/issues/2962) [#2963](https://github.com/honua-io/honua-sdk-js/issues/2963) [#2982](https://github.com/honua-io/honua-sdk-js/issues/2982) [#2983](https://github.com/honua-io/honua-sdk-js/issues/2983) [#2992](https://github.com/honua-io/honua-sdk-js/issues/2992) [#2997](https://github.com/honua-io/honua-sdk-js/issues/2997)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.6.0 || ^0.7.0

## [0.8.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.7.0...mcp-server-v0.8.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* **mcp,cli:** @honua/sdk-js/cli no longer statically re-exports optional peer @honua/honua-migrate; import migration helpers directly from @honua/honua-migrate.
* **sdk:** 1.0 canonical Query, unified errors, safe client defaults, and pruned subpath exports ([#2902](https://github.com/honua-io/honua-sdk-js/issues/2902))

### Features

* **sdk:** 1.0 canonical Query, unified errors, safe client defaults, and pruned subpath exports ([#2902](https://github.com/honua-io/honua-sdk-js/issues/2902)) ([0e28efa](https://github.com/honua-io/honua-sdk-js/commit/0e28efae1c016d1a838f5f8b3f84e88defa470da))


### Bug Fixes

* **mcp,cli:** advance SDK peer bridge to 0.6/0.7 and decouple /cli from optional honua-migrate ([#2919](https://github.com/honua-io/honua-sdk-js/issues/2919)) ([576301d](https://github.com/honua-io/honua-sdk-js/commit/576301d950dcdcfd8240a2a48efef87d877247b5))
* **sdk:** harden receipt redaction, split packages, and native-first metadata ([#2887](https://github.com/honua-io/honua-sdk-js/issues/2887)) ([ab45b40](https://github.com/honua-io/honua-sdk-js/commit/ab45b40ac0722f38bbb92c759ade429e3647acff))
* **security:** resolve CodeQL cache-poisoning, password-hash, and Scorecard token-permission alerts ([#2929](https://github.com/honua-io/honua-sdk-js/issues/2929)) ([73b4a1a](https://github.com/honua-io/honua-sdk-js/commit/73b4a1ad423a3246bea4021ed94ec221be619a0c))

## [0.7.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.6.4...mcp-server-v0.7.0) (2026-11-30)


### ⚠ BREAKING CHANGES

* **mcp:** remove the SDK skill exposure ([#2869](https://github.com/honua-io/honua-sdk-js/issues/2869))

### Features

* **mcp:** remove the SDK skill exposure ([#2869](https://github.com/honua-io/honua-sdk-js/issues/2869)) ([77d6eac](https://github.com/honua-io/honua-sdk-js/commit/77d6eac7faa69974e209c2213994b5e15e89cb81))


### Bug Fixes

* **mcp:** advance reviewed SDK peer bridge to 0.5 and 0.6 ([#2880](https://github.com/honua-io/honua-sdk-js/issues/2880)) ([1470c96](https://github.com/honua-io/honua-sdk-js/commit/1470c96d8b7de7a3b48efbf33c39012e597365e1))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.5.0 || ^0.6.0

## [0.6.4](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.6.3...mcp-server-v0.6.4) (2026-11-30)


### Features

* **cli:** scene MCP tools and JSON schema, native honua gp process workflow ([1c4f67a](https://github.com/honua-io/honua-sdk-js/commit/1c4f67a94557d325013b69755fa64bd21bc01319))
* **scene:** MCP scene tools, versioned JSON output and negative matrix ([#1432](https://github.com/honua-io/honua-sdk-js/issues/1432)) ([e0b8435](https://github.com/honua-io/honua-sdk-js/commit/e0b843503478129b16ae19a4eb1ef48fdbd791ac))


### Bug Fixes

* **certification:** strict license timestamps and receipt-checked drill; eval keys behind a trunk-only environment and redacted provider errors ([#1382](https://github.com/honua-io/honua-sdk-js/issues/1382), [#1458](https://github.com/honua-io/honua-sdk-js/issues/1458)) ([2c12eb2](https://github.com/honua-io/honua-sdk-js/commit/2c12eb2b789e82ab0bc63b8db0e0765a2789dbd7))
* **eval:** fail a non-trunk live-eval dispatch instead of passing with no evaluation ([#1458](https://github.com/honua-io/honua-sdk-js/issues/1458), [#2710](https://github.com/honua-io/honua-sdk-js/issues/2710)) ([1e3b650](https://github.com/honua-io/honua-sdk-js/commit/1e3b6506e92bbe15ba2148f550709bef3059a784))
* **eval:** install live model SDKs with npm ci from an exact lockfile ([#1458](https://github.com/honua-io/honua-sdk-js/issues/1458)) ([bd62acc](https://github.com/honua-io/honua-sdk-js/commit/bd62accaa04550c811ab5f7f8ce1ff828654edbd))
* **mcp:** an empty certification topology means durable ([#2710](https://github.com/honua-io/honua-sdk-js/issues/2710)) ([e0d7ce3](https://github.com/honua-io/honua-sdk-js/commit/e0d7ce34311b1ff550acd9437c88414b8358963e))
* **mcp:** refuse an unknown certification topology instead of treating it as durable ([#2710](https://github.com/honua-io/honua-sdk-js/issues/2710)) ([e813bb6](https://github.com/honua-io/honua-sdk-js/commit/e813bb686d7334ede6a341820b0e0fd870b2c000))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.4.0 || ^0.5.0

## [0.6.3](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.6.2...mcp-server-v0.6.3) (2026-11-28)


### Features

* **control-plane:** regenerate Admin client for folders and paged list envelopes ([#2788](https://github.com/honua-io/honua-sdk-js/issues/2788)) ([78a9fc5](https://github.com/honua-io/honua-sdk-js/commit/78a9fc5674eb4ac347e1a4fece66453fc5bd90f5))


### Bug Fixes

* **docs,mcp:** skip optional migration snippet in INSTALL.md and widen mcp app-platform peer range ([#2789](https://github.com/honua-io/honua-sdk-js/issues/2789)) ([c76a8c1](https://github.com/honua-io/honua-sdk-js/commit/c76a8c1d24ffa22fbb84b5117470ae15acc7b7fe))
* **release:** pin MCP 0.6.2 for SDK publication ([f11d01e](https://github.com/honua-io/honua-sdk-js/commit/f11d01e210b9a5fbda6f45a8f6b8716d57333583))
* **release:** pin MCP 0.6.2 for SDK publication ([53695d2](https://github.com/honua-io/honua-sdk-js/commit/53695d2e8cf800c9e2ea6ce00abaa43a98af0ca4))
* **sdk,cli,mcp:** harden GeoServices envelopes, admin transport, MCP bounds, and zero-Redis installer ([#2786](https://github.com/honua-io/honua-sdk-js/issues/2786)) ([8f3682d](https://github.com/honua-io/honua-sdk-js/commit/8f3682d7adc377e52b1049293a26b083135eff64))
* **sdk,mcp:** harden header merge, retryable headers, command errors, and proxy diagnostics ([#2785](https://github.com/honua-io/honua-sdk-js/issues/2785)) ([332c466](https://github.com/honua-io/honua-sdk-js/commit/332c466186c14ffbaec4792d0e93bd2e833fcbd3))


### Dependencies

* **mcp:** bump vitest to 4.1.12 and refresh vite in lockfile ([#2693](https://github.com/honua-io/honua-sdk-js/issues/2693)) ([e34721f](https://github.com/honua-io/honua-sdk-js/commit/e34721f9fbb8956ba95760cf7679631b1d90200e))

## [0.6.2](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.6.1...mcp-server-v0.6.2) (2026-11-21)


### Bug Fixes

* **mcp:** address live honua-server layers by serviceLayerIndex in certification ([#2645](https://github.com/honua-io/honua-sdk-js/issues/2645)) ([#2649](https://github.com/honua-io/honua-sdk-js/issues/2649)) ([acf32e9](https://github.com/honua-io/honua-sdk-js/commit/acf32e96229f2294b04d3039246ae4295d3823cf))
* **mcp:** key certification query pages by objectid in any case ([#2652](https://github.com/honua-io/honua-sdk-js/issues/2652)) ([531001d](https://github.com/honua-io/honua-sdk-js/commit/531001db2431fb1541ee371f36fff4e4599fc78f)), closes [#2651](https://github.com/honua-io/honua-sdk-js/issues/2651)
* **mcp:** review the SDK peer bridge onto 0.4 and 0.5 ([7ab711a](https://github.com/honua-io/honua-sdk-js/commit/7ab711a603bc3b415238111faf7de57c97464d08))
* **mcp:** review the SDK peer bridge onto 0.4 and 0.5 ([090aa3a](https://github.com/honua-io/honua-sdk-js/commit/090aa3ab613553ac12bb6ad4c6a7e26302493032)), closes [#2676](https://github.com/honua-io/honua-sdk-js/issues/2676)
* **npm:** install the SDK without the unresolved migrator ([#2657](https://github.com/honua-io/honua-sdk-js/issues/2657)) ([cffd2da](https://github.com/honua-io/honua-sdk-js/commit/cffd2daf31a68a469950d7cb50e1eb9f2d67cede)), closes [#2633](https://github.com/honua-io/honua-sdk-js/issues/2633)


### Documentation

* give the replacement PR its own head ([#2527](https://github.com/honua-io/honua-sdk-js/issues/2527)) ([0a1d8c3](https://github.com/honua-io/honua-sdk-js/commit/0a1d8c3ce163e4ac661010e6e13c5310e48d28c2))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.4.0 || ^0.5.0

## [0.6.1](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.6.0...mcp-server-v0.6.1) (2026-11-14)


### Bug Fixes

* pin @honua/mcp-server 0.6.0 for js-sdk 0.4.0 ([#2520](https://github.com/honua-io/honua-sdk-js/issues/2520)) ([afbb0f4](https://github.com/honua-io/honua-sdk-js/commit/afbb0f4901482e90a0ba5d37b4c282d9aeba4618))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.3.0 || ^0.4.0

## [0.6.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.5.1...mcp-server-v0.6.0) (2026-11-14)


### ⚠ BREAKING CHANGES

* **mcp:** import control-plane and studio from @honua/app-platform

### Bug Fixes

* **mcp:** import control-plane and studio from @honua/app-platform ([8ee23e4](https://github.com/honua-io/honua-sdk-js/commit/8ee23e4302149b4f0eb6a8789f5f6f68ba7f2208))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.3.0 || ^0.4.0

## [0.5.1](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.5.0...mcp-server-v0.5.1) (2026-11-14)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.3.0 || ^0.4.0

## [0.5.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.4.0...mcp-server-v0.5.0) (2026-11-14)


### ⚠ BREAKING CHANGES

* **sdk:** exported SDK names that carried MapPackage, ApiToken, HostedMap or AppPackage are renamed to MapDocument, ApiKey, SavedMap and AppVersion. The full old -> new list and the affected entry points are in docs/vocabulary-renames.md.

### refactor

* **sdk:** adopt the Honua vocabulary in public names ([#2409](https://github.com/honua-io/honua-sdk-js/issues/2409)) ([abe969c](https://github.com/honua-io/honua-sdk-js/commit/abe969cfa99284c100b8c0d6f5017968fafa8d74)), closes [#2348](https://github.com/honua-io/honua-sdk-js/issues/2348)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.3.0 || ^0.4.0

## [0.4.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.3.4...mcp-server-v0.4.0) (2026-11-14)


### ⚠ BREAKING CHANGES

* The @honua/sdk-js/esri-compat subpath is removed. Import @honua/sdk-js/client-compat. The standalone package is @honua/sdk-client-compat; the former package name is not installed by this SDK.
* @honua/sdk-esri-compat is replaced by @honua/sdk-client-compat, and the renamed exports have no aliases (see docs/split-packages.md). @honua/sdk-js/esri-compat is deprecated and removed in 0.4.0; import from @honua/sdk-js/client-compat instead.
* **release:** SDK and MCP require Node 22.12 or newer; Node 20 is unsupported in the next managed release. Preserve the recovered Node 20 bridge as its existing immutable release.

### refactor

* neutralize SDK public identifiers and the compatibility package ([#2283](https://github.com/honua-io/honua-sdk-js/issues/2283)) ([77aa010](https://github.com/honua-io/honua-sdk-js/commit/77aa010d0d712dc685f42dab84fd3451aa22e082))


### Features

* **agent:** bind cloud operations to verified runtime backends ([#2144](https://github.com/honua-io/honua-sdk-js/issues/2144)) ([f3fcb90](https://github.com/honua-io/honua-sdk-js/commit/f3fcb9061ce3355fa06e567c0d173e8d38a1c098))
* **agent:** integrate native workspace gateway and private workflows ([#2141](https://github.com/honua-io/honua-sdk-js/issues/2141)) ([afa8548](https://github.com/honua-io/honua-sdk-js/commit/afa85488c12a0239e89e2d0bc8a442cb76acc0c1))
* **cli:** delegate GP commands to the local devkit ([a161ea0](https://github.com/honua-io/honua-sdk-js/commit/a161ea0a12b9beb563b676547f348cb73c1ba605))
* **mcp:** add persistent local Honua agent gateway ([#2138](https://github.com/honua-io/honua-sdk-js/issues/2138)) ([160a17d](https://github.com/honua-io/honua-sdk-js/commit/160a17d50a5e2bfd8350357e30cae5fb1e240578))
* **mcp:** bind local agent connector to authorized workspace turns ([#2197](https://github.com/honua-io/honua-sdk-js/issues/2197)) ([28dc3e2](https://github.com/honua-io/honua-sdk-js/commit/28dc3e29c50baa5baafca3d0d68682214e5b453a))
* **mcp:** expose installed SDK skills and verified resources ([#2428](https://github.com/honua-io/honua-sdk-js/issues/2428)) ([abe20de](https://github.com/honua-io/honua-sdk-js/commit/abe20de293741cf83cdb25b3b84e22a63a0a29f1))
* remove the esri-compat entry point ([#2314](https://github.com/honua-io/honua-sdk-js/issues/2314)) ([11e1a9c](https://github.com/honua-io/honua-sdk-js/commit/11e1a9c6cb4c8c6d8971214fee884afbeb5eafc6))


### Bug Fixes

* **agent:** discover complete GIS workflows by default ([#2180](https://github.com/honua-io/honua-sdk-js/issues/2180)) ([#2181](https://github.com/honua-io/honua-sdk-js/issues/2181)) ([3c5d23a](https://github.com/honua-io/honua-sdk-js/commit/3c5d23a6fc622dd4523edaebb5ed7628ef6b1d79))
* **agent:** generate configs with verified published MCP 0.2.6 ([#2180](https://github.com/honua-io/honua-sdk-js/issues/2180)) ([#2185](https://github.com/honua-io/honua-sdk-js/issues/2185)) ([8bdda43](https://github.com/honua-io/honua-sdk-js/commit/8bdda43a1e4b64d4743558123b4b59b69327ce8e))
* **agent:** preserve resource windows and share GIS workflow guidance ([#2179](https://github.com/honua-io/honua-sdk-js/issues/2179)) ([4124550](https://github.com/honua-io/honua-sdk-js/commit/4124550556be29f9833c7bc9ce25720663074a2f))
* **create-honua-app:** certify the starter on SDK 0.2.6, the 2026.1 release pin ([#2205](https://github.com/honua-io/honua-sdk-js/issues/2205)) ([576dc70](https://github.com/honua-io/honua-sdk-js/commit/576dc70af9b1cd31bc1d978b8516668aa5b895bf))
* **mcp-cert:** give the scheduled candidate a real layer and count GeoServices extents ([#2253](https://github.com/honua-io/honua-sdk-js/issues/2253)) ([bb570cc](https://github.com/honua-io/honua-sdk-js/commit/bb570cc3d1ebce20b1bf3eabdf37ec2b7d1defc7)), closes [#2249](https://github.com/honua-io/honua-sdk-js/issues/2249)
* **mcp:** advance generated client pin to published 0.2.4 ([#2171](https://github.com/honua-io/honua-sdk-js/issues/2171)) ([8103be6](https://github.com/honua-io/honua-sdk-js/commit/8103be65aa8fbafe9853c3cd7d5be41babdef53e))
* **mcp:** answer honua-mcp --help without a configured endpoint ([#2247](https://github.com/honua-io/honua-sdk-js/issues/2247)) ([5a79811](https://github.com/honua-io/honua-sdk-js/commit/5a7981115c58458f5b71bfd47d6cf50b82120119)), closes [#2246](https://github.com/honua-io/honua-sdk-js/issues/2246)
* **mcp:** clear production audit findings on the GP CLI branch ([abef1f0](https://github.com/honua-io/honua-sdk-js/commit/abef1f0949145587b434d97b116479ce5e54afd8))
* **mcp:** pin generated clients to published @honua/mcp-server 0.3.2 ([#2371](https://github.com/honua-io/honua-sdk-js/issues/2371)) ([5262473](https://github.com/honua-io/honua-sdk-js/commit/5262473bf5509a860a6d51904799ad4b1cc0af88))
* **mcp:** pin the published MCP server at 0.3.0 ([#2323](https://github.com/honua-io/honua-sdk-js/issues/2323)) ([838965e](https://github.com/honua-io/honua-sdk-js/commit/838965ef57c04e5583027968d8b348b8cc80a7f9))
* **mcp:** raise @hono/node-server and qs above the production audit floors ([#2267](https://github.com/honua-io/honua-sdk-js/issues/2267)) ([3de57af](https://github.com/honua-io/honua-sdk-js/commit/3de57afc5dfda3a5cce60e52f6f3b636a3494812))
* **mcp:** refresh Hono server security dependency ([#2435](https://github.com/honua-io/honua-sdk-js/issues/2435)) ([e8962fc](https://github.com/honua-io/honua-sdk-js/commit/e8962fcecb831df006458ac9cf8fa98fae2aba6d))
* **mcp:** review the SDK peer bridge onto 0.2 and 0.3 ([#2320](https://github.com/honua-io/honua-sdk-js/issues/2320)) ([d990583](https://github.com/honua-io/honua-sdk-js/commit/d990583174d1a4e29228b025e6ab56414349939d))
* **release:** pin starters, playgrounds and generated MCP clients to the published SDK 0.3.4 and MCP 0.3.2 ([9c519c0](https://github.com/honua-io/honua-sdk-js/commit/9c519c016f8a238e7ffdf2be8ace2a5ed904ffbc))
* retire operating skills without auditable paired evidence ([#2336](https://github.com/honua-io/honua-sdk-js/issues/2336)) ([65f75f8](https://github.com/honua-io/honua-sdk-js/commit/65f75f8fea1aaa2d90845ab27d43aa53a3141697))


### Miscellaneous

* **release:** advance verified MCP bridge for Node 22 ([#2084](https://github.com/honua-io/honua-sdk-js/issues/2084)) ([9485939](https://github.com/honua-io/honua-sdk-js/commit/9485939daf567053597e7e0bf339c4bb505e8c1c))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.2.0 || ^0.3.0

## [0.3.4](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.3.3...mcp-server-v0.3.4) (2026-11-13)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.2.0 || ^0.3.0

## [0.3.3](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.3.2...mcp-server-v0.3.3) (2026-11-13)


### Bug Fixes

* **mcp:** pin generated clients to published @honua/mcp-server 0.3.2 ([#2371](https://github.com/honua-io/honua-sdk-js/issues/2371)) ([5262473](https://github.com/honua-io/honua-sdk-js/commit/5262473bf5509a860a6d51904799ad4b1cc0af88))
* **release:** pin starters, playgrounds and generated MCP clients to the published SDK 0.3.4 and MCP 0.3.2 ([9c519c0](https://github.com/honua-io/honua-sdk-js/commit/9c519c016f8a238e7ffdf2be8ace2a5ed904ffbc))

## [0.3.2](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.3.1...mcp-server-v0.3.2) (2026-11-13)


### Features

* **mcp:** expose installed SDK skills and verified resources ([#2428](https://github.com/honua-io/honua-sdk-js/issues/2428)) ([abe20de](https://github.com/honua-io/honua-sdk-js/commit/abe20de293741cf83cdb25b3b84e22a63a0a29f1))


### Bug Fixes

* **mcp:** refresh Hono server security dependency ([#2435](https://github.com/honua-io/honua-sdk-js/issues/2435)) ([e8962fc](https://github.com/honua-io/honua-sdk-js/commit/e8962fcecb831df006458ac9cf8fa98fae2aba6d))

## [0.3.1](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.3.0...mcp-server-v0.3.1) (2026-11-10)


### Bug Fixes

* **mcp:** pin the published MCP server at 0.3.0 ([#2323](https://github.com/honua-io/honua-sdk-js/issues/2323)) ([838965e](https://github.com/honua-io/honua-sdk-js/commit/838965ef57c04e5583027968d8b348b8cc80a7f9))
* retire operating skills without auditable paired evidence ([#2336](https://github.com/honua-io/honua-sdk-js/issues/2336)) ([65f75f8](https://github.com/honua-io/honua-sdk-js/commit/65f75f8fea1aaa2d90845ab27d43aa53a3141697))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.2.0 || ^0.3.0

## [0.3.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.10...mcp-server-v0.3.0) (2026-11-05)


### ⚠ BREAKING CHANGES

* The @honua/sdk-js/esri-compat subpath is removed. Import @honua/sdk-js/client-compat. The standalone package is @honua/sdk-client-compat; the former package name is not installed by this SDK.
* @honua/sdk-esri-compat is replaced by @honua/sdk-client-compat, and the renamed exports have no aliases (see docs/split-packages.md). @honua/sdk-js/esri-compat is removed in 0.3.0; import from @honua/sdk-js/client-compat instead.
* @honua/mcp-server tool names changed. Update agent tool allowlists:
  * honua_esri_gp_list_tasks -> honua_geoservices_gp_list_tasks
  * honua_esri_gp_describe_task -> honua_geoservices_gp_describe_task
  * honua_esri_gp_execute_task -> honua_geoservices_gp_execute_task

### refactor

* neutralize SDK public identifiers and the compatibility package ([#2283](https://github.com/honua-io/honua-sdk-js/issues/2283)) ([77aa010](https://github.com/honua-io/honua-sdk-js/commit/77aa010d0d712dc685f42dab84fd3451aa22e082))


### Features

* remove the esri-compat entry point ([#2314](https://github.com/honua-io/honua-sdk-js/issues/2314)) ([11e1a9c](https://github.com/honua-io/honua-sdk-js/commit/11e1a9c6cb4c8c6d8971214fee884afbeb5eafc6))


### Bug Fixes

* **mcp-cert:** give the scheduled candidate a real layer and count GeoServices extents ([#2253](https://github.com/honua-io/honua-sdk-js/issues/2253)) ([bb570cc](https://github.com/honua-io/honua-sdk-js/commit/bb570cc3d1ebce20b1bf3eabdf37ec2b7d1defc7)), closes [#2249](https://github.com/honua-io/honua-sdk-js/issues/2249)
* **mcp:** answer honua-mcp --help without a configured endpoint ([#2247](https://github.com/honua-io/honua-sdk-js/issues/2247)) ([5a79811](https://github.com/honua-io/honua-sdk-js/commit/5a7981115c58458f5b71bfd47d6cf50b82120119)), closes [#2246](https://github.com/honua-io/honua-sdk-js/issues/2246)
* **mcp:** raise @hono/node-server and qs above the production audit floors ([#2267](https://github.com/honua-io/honua-sdk-js/issues/2267)) ([3de57af](https://github.com/honua-io/honua-sdk-js/commit/3de57afc5dfda3a5cce60e52f6f3b636a3494812))
* **mcp:** review the SDK peer bridge onto 0.2 and 0.3 ([#2320](https://github.com/honua-io/honua-sdk-js/issues/2320)) ([d990583](https://github.com/honua-io/honua-sdk-js/commit/d990583174d1a4e29228b025e6ab56414349939d))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.2.0 || ^0.3.0

## [0.2.10](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.9...mcp-server-v0.2.10) (2026-10-24)


### Features

* **cli:** delegate GP commands to the local devkit ([a161ea0](https://github.com/honua-io/honua-sdk-js/commit/a161ea0a12b9beb563b676547f348cb73c1ba605))


### Bug Fixes

* **mcp:** clear production audit findings on the GP CLI branch ([abef1f0](https://github.com/honua-io/honua-sdk-js/commit/abef1f0949145587b434d97b116479ce5e54afd8))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.9](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.8...mcp-server-v0.2.9) (2026-10-22)


### Bug Fixes

* **create-honua-app:** certify the starter on SDK 0.2.6, the 2026.1 release pin ([#2205](https://github.com/honua-io/honua-sdk-js/issues/2205)) ([576dc70](https://github.com/honua-io/honua-sdk-js/commit/576dc70af9b1cd31bc1d978b8516668aa5b895bf))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.8](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.7...mcp-server-v0.2.8) (2026-10-21)


### Features

* **mcp:** bind local agent connector to authorized workspace turns ([#2197](https://github.com/honua-io/honua-sdk-js/issues/2197)) ([28dc3e2](https://github.com/honua-io/honua-sdk-js/commit/28dc3e29c50baa5baafca3d0d68682214e5b453a))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.7](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.6...mcp-server-v0.2.7) (2026-10-20)


### Bug Fixes

* **agent:** generate configs with verified published MCP 0.2.6 ([#2180](https://github.com/honua-io/honua-sdk-js/issues/2180)) ([#2185](https://github.com/honua-io/honua-sdk-js/issues/2185)) ([8bdda43](https://github.com/honua-io/honua-sdk-js/commit/8bdda43a1e4b64d4743558123b4b59b69327ce8e))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.6](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.5...mcp-server-v0.2.6) (2026-10-20)


### Bug Fixes

* **agent:** discover complete GIS workflows by default ([#2180](https://github.com/honua-io/honua-sdk-js/issues/2180)) ([#2181](https://github.com/honua-io/honua-sdk-js/issues/2181)) ([3c5d23a](https://github.com/honua-io/honua-sdk-js/commit/3c5d23a6fc622dd4523edaebb5ed7628ef6b1d79))
* **agent:** preserve resource windows and share GIS workflow guidance ([#2179](https://github.com/honua-io/honua-sdk-js/issues/2179)) ([4124550](https://github.com/honua-io/honua-sdk-js/commit/4124550556be29f9833c7bc9ce25720663074a2f))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.5](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.4...mcp-server-v0.2.5) (2026-10-19)


### Bug Fixes

* **mcp:** advance generated client pin to published 0.2.4 ([#2171](https://github.com/honua-io/honua-sdk-js/issues/2171)) ([8103be6](https://github.com/honua-io/honua-sdk-js/commit/8103be65aa8fbafe9853c3cd7d5be41babdef53e))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.4](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.3...mcp-server-v0.2.4) (2026-10-19)


### Features

* **agent:** bind cloud operations to verified runtime backends ([#2144](https://github.com/honua-io/honua-sdk-js/issues/2144)) ([f3fcb90](https://github.com/honua-io/honua-sdk-js/commit/f3fcb9061ce3355fa06e567c0d173e8d38a1c098))
* **agent:** integrate native workspace gateway and private workflows ([#2141](https://github.com/honua-io/honua-sdk-js/issues/2141)) ([afa8548](https://github.com/honua-io/honua-sdk-js/commit/afa85488c12a0239e89e2d0bc8a442cb76acc0c1))
* **mcp:** add persistent local Honua agent gateway ([#2138](https://github.com/honua-io/honua-sdk-js/issues/2138)) ([160a17d](https://github.com/honua-io/honua-sdk-js/commit/160a17d50a5e2bfd8350357e30cae5fb1e240578))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.3](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.2...mcp-server-v0.2.3) (2026-10-14)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.2](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.1...mcp-server-v0.2.2) (2026-10-13)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.1](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.2.0...mcp-server-v0.2.1) (2026-10-13)


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.2.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.19...mcp-server-v0.2.0) (2026-10-13)


### ⚠ BREAKING CHANGES

* **release:** SDK and MCP require Node 22.12 or newer; Node 20 is unsupported in the next managed release. Preserve the recovered Node 20 bridge as its existing immutable release.

### Miscellaneous

* **release:** advance verified MCP bridge for Node 22 ([#2084](https://github.com/honua-io/honua-sdk-js/issues/2084)) ([9485939](https://github.com/honua-io/honua-sdk-js/commit/9485939daf567053597e7e0bf339c4bb505e8c1c))


### Dependencies

* The following workspace dependencies were updated or retained
  * devDependencies
    * @honua/sdk-js retained at file:..
  * peerDependencies
    * @honua/sdk-js retained at ^0.1.17 || ^0.2.0

## [0.1.19](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.18...mcp-server-v0.1.19) (2026-10-12)


### Features

* **cli:** expose shared Studio draft save-version command ([#2050](https://github.com/honua-io/honua-sdk-js/issues/2050)) ([deed74d](https://github.com/honua-io/honua-sdk-js/commit/deed74d950203a91d5ae122a52c0e9b9a8e0917b))
* **control-plane:** preserve requested map publication intent ([#2046](https://github.com/honua-io/honua-sdk-js/issues/2046)) ([d879a70](https://github.com/honua-io/honua-sdk-js/commit/d879a706495599b95189702fb1b57019722b5c56))


### Bug Fixes

* **mcp:** isolate offline certification and materialize gRPC statistics ([#2068](https://github.com/honua-io/honua-sdk-js/issues/2068)) ([584551c](https://github.com/honua-io/honua-sdk-js/commit/584551c20dc059223814990d0a4964bbc7a5b8a2))
* **mcp:** preserve reviewed peer bridge across minor releases ([#2070](https://github.com/honua-io/honua-sdk-js/issues/2070)) ([3dbfac7](https://github.com/honua-io/honua-sdk-js/commit/3dbfac7b4eb637de4915a3d6ab819f79319f40e4))
* **mcp:** preserve the peer bridge for the Node 22 transition ([dbdc6d3](https://github.com/honua-io/honua-sdk-js/commit/dbdc6d37bb8c880936235033218fea2e3d723add))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.18
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.17 || ^0.2.0 to ^0.1.18

## [0.1.18](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.17...mcp-server-v0.1.18) (2026-10-12)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.17
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.16 to ^0.1.17

## [0.1.17](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.16...mcp-server-v0.1.17) (2026-10-12)


### Bug Fixes

* **installer:** select and pin the published MCP 0.1.16 client ([#2026](https://github.com/honua-io/honua-sdk-js/issues/2026)) ([05fca2c](https://github.com/honua-io/honua-sdk-js/commit/05fca2c688f877baf433ef7a2bdd8885b04deb09))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.16
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.15 to ^0.1.16

## [0.1.16](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.15...mcp-server-v0.1.16) (2026-10-11)


### Bug Fixes

* align local installer and bounded qualification with 2026.1 contracts ([#2020](https://github.com/honua-io/honua-sdk-js/issues/2020)) ([16074c4](https://github.com/honua-io/honua-sdk-js/commit/16074c49635c3cf8d84c2a90a57fbfd96dac509b))

## [0.1.15](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.14...mcp-server-v0.1.15) (2026-10-11)


### Bug Fixes

* **ci:** resume release checks without polling and reduce reseal churn ([#1977](https://github.com/honua-io/honua-sdk-js/issues/1977)) ([b56b988](https://github.com/honua-io/honua-sdk-js/commit/b56b988cb498cd9417cf57a30073723990ba76e8))
* complete query and installer audits and preserve dashboard focus ([#2008](https://github.com/honua-io/honua-sdk-js/issues/2008)) ([6db2a69](https://github.com/honua-io/honua-sdk-js/commit/6db2a6977807cfab654344f2965829af995186a0))
* **install:** mint the local agent key with read:* and re-issue legacy keys ([#2002](https://github.com/honua-io/honua-sdk-js/issues/2002)) ([8037630](https://github.com/honua-io/honua-sdk-js/commit/80376300772df954b58b040988ee969241aef149))
* **mcp-cert:** certify the pinned candidate with a real key; retire honua_propose_operation; add roster parity ([#2005](https://github.com/honua-io/honua-sdk-js/issues/2005)) ([164b32d](https://github.com/honua-io/honua-sdk-js/commit/164b32d5770aa7acea1fa0ece62e4a3aaa2031dd))
* refresh Admin contract and bind installed MCP identity ([#2018](https://github.com/honua-io/honua-sdk-js/issues/2018)) ([f7bc500](https://github.com/honua-io/honua-sdk-js/commit/f7bc500120431d422cd36c5f5fbbf8db9a9e220b))


### Performance

* slim SDK distribution and synchronize published client pins ([#2012](https://github.com/honua-io/honua-sdk-js/issues/2012)) ([eeab917](https://github.com/honua-io/honua-sdk-js/commit/eeab917d13241069937dd8a609de9fdc03aafcb7))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.15
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.14 to ^0.1.15

## [0.1.14](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.13...mcp-server-v0.1.14) (2026-10-06)


### Bug Fixes

* **mcp-proxy:** preserve the initialize-bound setup view across the proxy ([#1950](https://github.com/honua-io/honua-sdk-js/issues/1950)) ([ef1e3bd](https://github.com/honua-io/honua-sdk-js/commit/ef1e3bd909e2f30b2cb19463ede66f7427b86220))
* **mcp-server:** keep 3D point altitude in esri-json output; WFS extent drains observe cancellation ([1557f9f](https://github.com/honua-io/honua-sdk-js/commit/1557f9f8c6d84a40b5c1dca31d08817aa93a3207))
* **mcp-server:** query output format must match the payload; standalone aggregation observes MCP cancellation ([c1d2a0a](https://github.com/honua-io/honua-sdk-js/commit/c1d2a0a10f8035d6540f7597e37bb511a285f326))
* **mcp-server:** query output format must match the payload; standalone aggregation observes MCP cancellation ([5bb9005](https://github.com/honua-io/honua-sdk-js/commit/5bb900551d178e01c14f7c4a880e15001cb89ba2))


### Documentation

* **mcp:** make mcp/README.md blocks run against the 2026.1 candidate ([55cd8bd](https://github.com/honua-io/honua-sdk-js/commit/55cd8bd4ecd151c74839d6431acb50a860216fe6))
* **mcp:** make mcp/README.md blocks run against the 2026.1 candidate ([56991c2](https://github.com/honua-io/honua-sdk-js/commit/56991c24edddc01ab53bc1eeb6612cac00d6a37d))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.14
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.13 to ^0.1.14

## [0.1.13](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.12...mcp-server-v0.1.13) (2026-10-04)


### Bug Fixes

* **ci:** fail when the JS SDK job skips the browser smoke suite ([3c96e76](https://github.com/honua-io/honua-sdk-js/commit/3c96e7611461dce20bb2bff13a4b633d0c6c25c3))
* **mcp:** fail closed on invalid proxy initialize and certify the installed executable ([#1877](https://github.com/honua-io/honua-sdk-js/issues/1877)) ([eecea68](https://github.com/honua-io/honua-sdk-js/commit/eecea688b42076f8cff0616e389bc34ecd1fb25d))
* **mcp:** override fast-uri to 3.1.8 ([55d375f](https://github.com/honua-io/honua-sdk-js/commit/55d375fc4cce4f46d9aad42a6e4d9eb782cef151))
* **mcp:** preserve initialize-bound views in the published proxy ([#1876](https://github.com/honua-io/honua-sdk-js/issues/1876)) ([94d2fd3](https://github.com/honua-io/honua-sdk-js/commit/94d2fd3f0677dd86ad7c73e47ce08aa59c81ea82))


### Documentation

* make the getting-started blocks run against the 2026.1 candidate (R28) ([#1900](https://github.com/honua-io/honua-sdk-js/issues/1900)) ([8715567](https://github.com/honua-io/honua-sdk-js/commit/8715567ff3e6f054a81540e0f521ce346d6a9f73))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.13
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.12 to ^0.1.13

## [0.1.12](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.11-beta.0...mcp-server-v0.1.12) (2026-09-29)


### Features

* **release:** release the JS packages as stable 0.x from 0.2.0 ([#1841](https://github.com/honua-io/honua-sdk-js/issues/1841)) ([e588f33](https://github.com/honua-io/honua-sdk-js/commit/e588f338d1779d038f85d577a1187a8792a7eb87))


### Bug Fixes

* **control-plane:** refresh and verify the release Admin contract pin ([#1843](https://github.com/honua-io/honua-sdk-js/issues/1843)) ([24a15cf](https://github.com/honua-io/honua-sdk-js/commit/24a15cf2f1759a0be6bb9686fbd0e2db9b73069f))


### Miscellaneous

* **release:** cut the first stable release as 0.1.12, not 0.2.0 ([#1845](https://github.com/honua-io/honua-sdk-js/issues/1845)) ([b831ad8](https://github.com/honua-io/honua-sdk-js/commit/b831ad832ca8d764968a6d91af5f699dbfdecdd9))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.12
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.11-beta.0 to ^0.1.12

## [0.1.11-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.10-beta.0...mcp-server-v0.1.11-beta.0) (2026-09-29)


### Features

* **cli:** qualify bounded local setup and style/render ([#1786](https://github.com/honua-io/honua-sdk-js/issues/1786)) ([0a2a459](https://github.com/honua-io/honua-sdk-js/commit/0a2a459c7c11f518cd796cee2251d7c69768b377))
* **eval:** grade the full workflow and make local install ready ([#1784](https://github.com/honua-io/honua-sdk-js/issues/1784)) ([e6218d5](https://github.com/honua-io/honua-sdk-js/commit/e6218d52e1ab92c8c07ed19bf0310b91a1a975a2))
* **mcp:** retarget zero-to-map to the operator roster ([#1780](https://github.com/honua-io/honua-sdk-js/issues/1780)) ([d10ee0c](https://github.com/honua-io/honua-sdk-js/commit/d10ee0c124b6da69273462f4facfa7ff3f9a230b))


### Bug Fixes

* **control-plane:** propagate command correlation identity ([0ea481a](https://github.com/honua-io/honua-sdk-js/commit/0ea481a168d9be4557ac02b97bc78518980c9561))
* **control-plane:** propagate command correlation identity ([3651c1d](https://github.com/honua-io/honua-sdk-js/commit/3651c1dcc314ade61af953ac139747c1c2d85f1e))
* **esri-compat:** keep leftover FeatureLayer constructor options ([#1805](https://github.com/honua-io/honua-sdk-js/issues/1805)) ([9fb77e6](https://github.com/honua-io/honua-sdk-js/commit/9fb77e625b7873084ea646c6468b8ac25211a6c8))
* **mcp:** move ip-address past GHSA-rpw4-54j3-4h4q and GHSA-2vr4-cq9g-pvrc ([#1821](https://github.com/honua-io/honua-sdk-js/issues/1821)) ([5ccaa07](https://github.com/honua-io/honua-sdk-js/commit/5ccaa07ccf8fad216d89da38949ee91300ed5a1e))
* **mcp:** preserve and qualify bounded setup views ([7ae5927](https://github.com/honua-io/honua-sdk-js/commit/7ae59277c6c00ae43bcc425138e62ac0f143c17a))
* **mcp:** preserve workflow view across stdio proxy requests ([89494fe](https://github.com/honua-io/honua-sdk-js/commit/89494fefea654b388304053b4b0d715e5d88d53f))
* **mcp:** qualify bounded setup catalogs against pinned descriptors ([e18f905](https://github.com/honua-io/honua-sdk-js/commit/e18f905f37daa093de5912e3f669fda17c44d69b))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.11-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.10-beta.0 to ^0.1.11-beta.0

## [0.1.10-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.9-beta.0...mcp-server-v0.1.10-beta.0) (2026-09-22)


### Bug Fixes

* **cli:** harden admin and connection command contracts ([#1598](https://github.com/honua-io/honua-sdk-js/issues/1598)) ([b3ad280](https://github.com/honua-io/honua-sdk-js/commit/b3ad28019c865634b9989f7919d6db2d5bb3e7f5))
* **mcp:** verify zero-to-map config pins ([#1550](https://github.com/honua-io/honua-sdk-js/issues/1550)) ([2ae8bbd](https://github.com/honua-io/honua-sdk-js/commit/2ae8bbd0bca37edf84dfa0695d43fe8317bc3e74))
* **release:** prove published-layer style rendering and pin the preflight to the full catalog ([#1542](https://github.com/honua-io/honua-sdk-js/issues/1542)) ([f936d37](https://github.com/honua-io/honua-sdk-js/commit/f936d37bf6c41d64f5e7a2daf6d0d89f8faeb8f5))
* **release:** prove visible decoded pixels in zero-to-map render receipts ([#1644](https://github.com/honua-io/honua-sdk-js/issues/1644)) ([6c1e593](https://github.com/honua-io/honua-sdk-js/commit/6c1e593ce9dee03dcca4c4afde6343a89f53a69c))
* take trunk green (MCP import contract, Kepler fflate, exception renewal) ([#1623](https://github.com/honua-io/honua-sdk-js/issues/1623)) ([e495f14](https://github.com/honua-io/honua-sdk-js/commit/e495f14f8d04b7c5c6ee570c516be96dbab37815))


### Documentation

* **zero-to-map:** state the server allowlist entry the journey's database secret reference needs ([33cff9c](https://github.com/honua-io/honua-sdk-js/commit/33cff9cdb6e81223243a76bc2eff24cda6b8f194))
* **zero-to-map:** state the server allowlist entry the journey's database secret reference needs ([cec6a4d](https://github.com/honua-io/honua-sdk-js/commit/cec6a4d3eeccc32c5ea2eab1eba56fd229d3eb22))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.10-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.9-beta.0 to ^0.1.10-beta.0

## [0.1.9-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.8-beta.0...mcp-server-v0.1.9-beta.0) (2026-08-29)


### Bug Fixes

* **mcp:** match the bin entrypoint through npm's .bin symlink ([#1533](https://github.com/honua-io/honua-sdk-js/issues/1533)) ([f3dbb78](https://github.com/honua-io/honua-sdk-js/commit/f3dbb78bdc80e5272cefadc27e7e91a63d9fe067))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.9-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.8-beta.0 to ^0.1.9-beta.0

## [0.1.8-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.7-beta.0...mcp-server-v0.1.8-beta.0) (2026-08-26)


### Features

* **agent:** release-scoped terminal skills and local documentation MCP ([#1454](https://github.com/honua-io/honua-sdk-js/issues/1454)) ([f0d040e](https://github.com/honua-io/honua-sdk-js/commit/f0d040ec381039f35dfd2c2d7db504e733bf3dee))
* complete the 2026.1 AI control-plane and map journey ([#1375](https://github.com/honua-io/honua-sdk-js/issues/1375)) ([8698811](https://github.com/honua-io/honua-sdk-js/commit/86988113f5f84301546e1b8a848d327e8cede5a2))


### Bug Fixes

* **ci:** make the two scheduled lanes able to succeed ([#1355](https://github.com/honua-io/honua-sdk-js/issues/1355)) ([9dd5a70](https://github.com/honua-io/honua-sdk-js/commit/9dd5a707e2eb24bec5d0529b0ec53a7ecc662a58))
* **mcp:** fail closed on ambiguous proxy auth ([abc002b](https://github.com/honua-io/honua-sdk-js/commit/abc002b7d798390e1c96b8a53012eb9e937738d8))
* **mcp:** fail closed on ambiguous proxy auth ([8477a9d](https://github.com/honua-io/honua-sdk-js/commit/8477a9dd932c029a557ad53d7411e5a74184b854))
* **release:** derive the zero-to-map catalog roster and pin an installable MCP package ([#1457](https://github.com/honua-io/honua-sdk-js/issues/1457)) ([f3ba8b2](https://github.com/honua-io/honua-sdk-js/commit/f3ba8b2d21525b51764d238cd630b07df0b47c0c))


### Documentation

* harden GIS SDK truth, packaging, and MCP boundaries ([#1434](https://github.com/honua-io/honua-sdk-js/issues/1434)) ([7dfb669](https://github.com/honua-io/honua-sdk-js/commit/7dfb6695fe4e2a2ad886317873c7eae8ba4ff52d))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.8-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.7-beta.0 to ^0.1.8-beta.0

## [0.1.7-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.6-beta.0...mcp-server-v0.1.7-beta.0) (2026-08-13)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.7-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.6-beta.0 to ^0.1.7-beta.0

## [0.1.6-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.5-beta.0...mcp-server-v0.1.6-beta.0) (2026-08-13)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.6-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.5-beta.0 to ^0.1.6-beta.0

## [0.1.5-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.4-beta.0...mcp-server-v0.1.5-beta.0) (2026-08-13)


### Bug Fixes

* **security:** remediate SDK scanning alerts ([#1174](https://github.com/honua-io/honua-sdk-js/issues/1174)) ([1a173b1](https://github.com/honua-io/honua-sdk-js/commit/1a173b1b2dcca6f849c6306769c92b0b336615b3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.5-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.4-beta.0 to ^0.1.5-beta.0

## [0.1.4-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.3-beta.0...mcp-server-v0.1.4-beta.0) (2026-08-05)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.4-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.3-beta.0 to ^0.1.4-beta.0

## [0.1.3-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.2-beta.0...mcp-server-v0.1.3-beta.0) (2026-08-05)


### Features

* **mcp:** protocol-neutral tool contract ([#1018](https://github.com/honua-io/honua-sdk-js/issues/1018)) ([c6630b8](https://github.com/honua-io/honua-sdk-js/commit/c6630b8a7ad812264be845cca2b5135b25f7ef6e)), closes [#1005](https://github.com/honua-io/honua-sdk-js/issues/1005)


### Bug Fixes

* **dev:** make Windows npm launches portable ([9032b0f](https://github.com/honua-io/honua-sdk-js/commit/9032b0fe1f21dca42a780a05fa4d5664408c457f))
* **dev:** make Windows npm launches portable ([b901fd9](https://github.com/honua-io/honua-sdk-js/commit/b901fd9cc11379e1489ed9c6573e080f8b0e0864)), closes [#826](https://github.com/honua-io/honua-sdk-js/issues/826)
* **offline:** reject credential-shaped persisted identities and prove the stores stay credential-free ([#975](https://github.com/honua-io/honua-sdk-js/issues/975)) ([cefac80](https://github.com/honua-io/honua-sdk-js/commit/cefac80c5f3538a42e6efca785c4b1fdb9e6bd0e))


### Documentation

* **mcp:** publish the cross-model MCP eval scorecard on the docs site ([#993](https://github.com/honua-io/honua-sdk-js/issues/993)) ([6cd6fee](https://github.com/honua-io/honua-sdk-js/commit/6cd6feeed5213254c766e3e85d39e55ac52a459a))
* **readme:** generate or gate the README's volatile claims and current them ([#1068](https://github.com/honua-io/honua-sdk-js/issues/1068)) ([11667c4](https://github.com/honua-io/honua-sdk-js/commit/11667c468e07594108b7452ac9c2494291a37228))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.3-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.2-beta.0 to ^0.1.3-beta.0

## [0.1.2-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.1-beta.0...mcp-server-v0.1.2-beta.0) (2026-07-21)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.2-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.1-beta.0 to ^0.1.2-beta.0

## [0.1.1-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.1.0-beta.0...mcp-server-v0.1.1-beta.0) (2026-07-21)


### Features

* **agent:** execute approved steps through audited SDK/MCP boundary ([#460](https://github.com/honua-io/honua-sdk-js/issues/460)) ([6d9ddd3](https://github.com/honua-io/honua-sdk-js/commit/6d9ddd3d5f99e5c2b201393e1b9e8d9d2c94b4c8))
* finalize the reviewed root SDK surface ([#464](https://github.com/honua-io/honua-sdk-js/issues/464)) ([dd47d20](https://github.com/honua-io/honua-sdk-js/commit/dd47d205dba4fd3684508f7709b7a5e59df4edd3))
* **mcp:** certify the NL map-control tool surface ([#636](https://github.com/honua-io/honua-sdk-js/issues/636)) ([f9f8c9f](https://github.com/honua-io/honua-sdk-js/commit/f9f8c9fd0c4d1808aae36f3a599c717e60c51271))


### Bug Fixes

* **mcp:** clear body-parser audit advisory ([#720](https://github.com/honua-io/honua-sdk-js/issues/720)) ([1d3a095](https://github.com/honua-io/honua-sdk-js/commit/1d3a095170c8eb02b0204813429b4f5cc7fbd230))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.1-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.1.0-beta.0 to ^0.1.1-beta.0

## [0.1.0-beta.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.20-alpha.0...mcp-server-v0.1.0-beta.0) (2026-07-08)


### Features

* **mcp:** A5 provability — deep cert contracts, self-proving artifacts, evals leaderboard ([#372](https://github.com/honua-io/honua-sdk-js/issues/372)) ([6f0b6bb](https://github.com/honua-io/honua-sdk-js/commit/6f0b6bb7ca6de210c7a98bee2f3404f3865eb85b))


### Bug Fixes

* **mcp:** certify platform-free style tool degradation without conformance failure ([#376](https://github.com/honua-io/honua-sdk-js/issues/376)) ([a09735a](https://github.com/honua-io/honua-sdk-js/commit/a09735af8725be65461a329d33cd4aae45b938fd))


### Documentation

* **mcp:** stop claiming Honua supports AI feature editing (ADR-0028) ([#375](https://github.com/honua-io/honua-sdk-js/issues/375)) ([86168eb](https://github.com/honua-io/honua-sdk-js/commit/86168eb40ef7e852373a3160361be6b4bede4712))


### Miscellaneous

* graduate to beta ([#380](https://github.com/honua-io/honua-sdk-js/issues/380)) ([d28cac9](https://github.com/honua-io/honua-sdk-js/commit/d28cac9fc44dd87ad0800d663fb3aa5d5b4b8bc1))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.1.0-beta.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.20-alpha.0 to ^0.1.0-beta.0

## [0.0.20-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.19-alpha.0...mcp-server-v0.0.20-alpha.0) (2026-07-06)


### Features

* **mcp/eval:** add the three P1 north-star workflows as gate scenarios ([#359](https://github.com/honua-io/honua-sdk-js/issues/359)) ([35e2cca](https://github.com/honua-io/honua-sdk-js/commit/35e2ccaf54c797c20b2aab86c8326196be3f581e))
* **mcp:** add Bedrock-backed Claude driver for cross-model eval ([#338](https://github.com/honua-io/honua-sdk-js/issues/338)) ([3f862b4](https://github.com/honua-io/honua-sdk-js/commit/3f862b49276c9b0649eea086ed69059884b9250e))
* **mcp:** certify the real /mcp operator surface, retire the static server ([#347](https://github.com/honua-io/honua-sdk-js/issues/347)) ([2f53cad](https://github.com/honua-io/honua-sdk-js/commit/2f53cad8ae4393f1f1dfa9ce7a33f6aa5e29c817))
* **mcp:** live cross-model eval lane + fresh OpenAI default and catalog audit ([#346](https://github.com/honua-io/honua-sdk-js/issues/346)) ([f63f96a](https://github.com/honua-io/honua-sdk-js/commit/f63f96a0db076aa47d4e7a18223511c807325622))
* **mcp:** operator-surface eval corpus for live cross-model AI proof ([#340](https://github.com/honua-io/honua-sdk-js/issues/340)) ([9703c4a](https://github.com/honua-io/honua-sdk-js/commit/9703c4a4f6d0a2af76aca9a3f0bb3a3d1d1a4072))
* **mcp:** stdio-proxy transport parity + cross-model workflow eval ([#336](https://github.com/honua-io/honua-sdk-js/issues/336)) ([7d3ef7c](https://github.com/honua-io/honua-sdk-js/commit/7d3ef7cb7240b54e235c04042d838529f69a5338))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.20-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.19-alpha.0 to ^0.0.20-alpha.0

## [0.0.19-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.18-alpha.0...mcp-server-v0.0.19-alpha.0) (2026-06-28)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.19-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.18-alpha.0 to ^0.0.19-alpha.0

## [0.0.18-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.17-alpha.0...mcp-server-v0.0.18-alpha.0) (2026-06-28)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.18-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.17-alpha.0 to ^0.0.18-alpha.0

## [0.0.17-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.16-alpha.0...mcp-server-v0.0.17-alpha.0) (2026-06-27)


### Bug Fixes

* **core:** correct cross-transport protocol-format divergences ([#323](https://github.com/honua-io/honua-sdk-js/issues/323)) ([903ed09](https://github.com/honua-io/honua-sdk-js/commit/903ed099fe0582f83429afa0468d3f6f4f08e03a)), closes [#312](https://github.com/honua-io/honua-sdk-js/issues/312)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.17-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.16-alpha.0 to ^0.0.17-alpha.0

## [0.0.16-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.15-alpha.0...mcp-server-v0.0.16-alpha.0) (2026-06-27)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.16-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.15-alpha.0 to ^0.0.16-alpha.0

## [0.0.15-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.14-alpha.0...mcp-server-v0.0.15-alpha.0) (2026-06-27)


### Features

* **mcp:** deterministic MCP certification artifact (conformance + round-trip) ([#1956](https://github.com/honua-io/honua-sdk-js/issues/1956)) ([#303](https://github.com/honua-io/honua-sdk-js/issues/303)) ([50771b7](https://github.com/honua-io/honua-sdk-js/commit/50771b725ed06761d11879cd5154f82f8550a32a))


### Bug Fixes

* **sdk,mcp:** resolve OData/OGC pagination and MCP tool defects ([#302](https://github.com/honua-io/honua-sdk-js/issues/302)) ([f3cde34](https://github.com/honua-io/honua-sdk-js/commit/f3cde34deb49fbac44cd688361450403f815ddb7))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.15-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.14-alpha.0 to ^0.0.15-alpha.0

## [0.0.14-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.13-alpha.0...mcp-server-v0.0.14-alpha.0) (2026-06-10)


### Bug Fixes

* **security:** resolve high-severity CodeQL findings ([#259](https://github.com/honua-io/honua-sdk-js/issues/259)) ([fc722c3](https://github.com/honua-io/honua-sdk-js/commit/fc722c36f582cfb55e2104afb0c26344a1392d4e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.14-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.13-alpha.0 to ^0.0.14-alpha.0

## [0.0.13-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.12-alpha.0...mcp-server-v0.0.13-alpha.0) (2026-06-09)


### Features

* add honua://styles resources + get_style/apply_style_preset MCP tools ([#14](https://github.com/honua-io/honua-sdk-js/issues/14)) ([#252](https://github.com/honua-io/honua-sdk-js/issues/252)) ([35ff5f1](https://github.com/honua-io/honua-sdk-js/commit/35ff5f16adfe435e9d67794c877fe000905c9d9d))
* SDK: Studio package family projections and validation response contracts ([#230](https://github.com/honua-io/honua-sdk-js/issues/230)) ([e66211d](https://github.com/honua-io/honua-sdk-js/commit/e66211d6e22b4f6b39d804833289f6d9234348f5))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.13-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.12-alpha.0 to ^0.0.13-alpha.0

## [0.0.12-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.11-alpha.0...mcp-server-v0.0.12-alpha.0) (2026-05-20)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.12-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.11-alpha.0 to ^0.0.12-alpha.0

## [0.0.11-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.10-alpha.0...mcp-server-v0.0.11-alpha.0) (2026-05-20)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.11-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.10-alpha.0 to ^0.0.11-alpha.0

## [0.0.10-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.9-alpha.0...mcp-server-v0.0.10-alpha.0) (2026-05-12)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.10-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.9-alpha.0 to ^0.0.10-alpha.0

## [0.0.9-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.8-alpha.0...mcp-server-v0.0.9-alpha.0) (2026-05-11)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.9-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.8-alpha.0 to ^0.0.9-alpha.0

## [0.0.8-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.7-alpha.0...mcp-server-v0.0.8-alpha.0) (2026-05-11)


### Features

* **#154:** add agentic map tool schemas ([#155](https://github.com/honua-io/honua-sdk-js/issues/155)) ([e734267](https://github.com/honua-io/honua-sdk-js/commit/e7342675d9a384d462c15a5b5a671f4ef06d077d))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.8-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.7-alpha.0 to ^0.0.8-alpha.0

## [0.0.7-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.6-alpha.0...mcp-server-v0.0.7-alpha.0) (2026-05-07)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.7-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.6-alpha.0 to ^0.0.7-alpha.0

## [0.0.6-alpha.0](https://github.com/honua-io/honua-sdk-js/compare/mcp-server-v0.0.5-alpha.0...mcp-server-v0.0.6-alpha.0) (2026-05-07)


### Features

* add auth credential lifecycle provider ([#50](https://github.com/honua-io/honua-sdk-js/issues/50)) ([ed4df24](https://github.com/honua-io/honua-sdk-js/commit/ed4df244dc3d2274e50d2417e5deef302443bd20))
* comprehensive JavaScript SDK enhancements for mobile integration ([094efb2](https://github.com/honua-io/honua-sdk-js/commit/094efb2831f6a3aa51479888138a0df576678e69)), closes [#359](https://github.com/honua-io/honua-sdk-js/issues/359)
* SDK publishing, geocoding client, and developer docs ([#7](https://github.com/honua-io/honua-sdk-js/issues/7)) ([9ceca23](https://github.com/honua-io/honua-sdk-js/commit/9ceca23c8eb59903846334eb7301044b27db66be))


### Bug Fixes

* close JS SDK audit and demo gaps ([a820bd7](https://github.com/honua-io/honua-sdk-js/commit/a820bd7ab6460226ea457dd82cbae578ad1b2051))
* **deps:** refresh mcp lockfile for security patches ([81cf79d](https://github.com/honua-io/honua-sdk-js/commit/81cf79d6119218b6daeb6c9b6cdf28f578989be9))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @honua/sdk-js bumped from file:.. to 0.0.6-alpha.0
  * peerDependencies
    * @honua/sdk-js bumped from ^0.0.5-alpha.0 to ^0.0.6-alpha.0
