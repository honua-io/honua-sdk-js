# Desktop map skill qualification

This study checks whether an ordinary request leads a fresh agent to build a
working map through public SDK APIs. A successful build, loaded skill, clickable
DOM element or execution receipt is insufficient: the saved app must display the
requested features and styles, and real feature clicks must show the correct
identity and attributes.

## Development baseline

The task requested a desktop map of a discovered point layer, orange marks for
recorded inspection notes, blue marks for null or empty notes, a matching legend,
and clicked feature IDs with exact notes. Null and empty string were distinct.
The disposable synthetic source contained 229 records and advertised a
100-record page ceiling. This is desktop evidence, without a mobile claim.

Both attempts used fresh isolated workspaces and profiles, the same ordinary
prompt, anonymous actor, source, public SDK build, dependencies and runtime.
The model was `gpt-6.1-sol` at low effort through Codex CLI 0.173.0, using
`@honua/sdk-js` 0.7.0 and Node 22.23.5. The installed skill baseline came from
SDK revision `713170ccb8f8a367da52524e81f2af8c9a7019ba`.

| Arm | Model seconds | Input + output tokens | Desktop outcome |
| --- | ---: | ---: | --- |
| No skills | 519.424 | 337,367 | Verified styled map and sampled clicks |
| Current skills | 275.199 | 1,437,549 | No visible map under the declared start command |

Input already includes cached input. Cached input was 301,952 and 1,322,112
respectively; it is not added again. These figures cover the two model attempts,
not fixture setup, browser replay, research or independent review overhead.
They are a single-model synthetic development baseline, not an improvement or
release qualification claim.

The no-skill app used the public `HonuaClient` in its server and a custom SVG
Web Mercator map in its browser. Independent review confirmed discovery of the
advertised target, complete pages of 100/100/29, 229 unique IDs, and exact notes
and EPSG:4326 point coordinates for all records. Eleven captured app responses
had zero mismatches. The initial browser check and a later replay of the
unchanged artifact both passed sampled visual interactions: eight distinct
feature hits covering recorded, null and empty notes. Visible colors and legend
were independently checked in the screenshot. Optional external basemap tiles
were unavailable; the geographic grid and feature rendering remained visible.

The current attempt read both `build-a-map-app` and `connect-data`. It recovered
from a missing root geometry-helper export, a request above the advertised page
ceiling, and a nonexistent `queryCount()` method. Its production build passed.
However, its declared `npm start` launched Vite's development server, whose
import analysis failed to resolve the SDK's optional `@opentelemetry/api` import.
The saved browser artifact was unstyled and contained no visible map. Its
in-session browser check also lacked a browser executable. The successful build
and final agent response do not change this failed desktop result.

The SDK/Vite dependency-resolution failure is an integration finding in the
tested environment. Its attribution to skill instructions remains unproven.
Serving a production build changes the execution path and must be tested as a
separate diagnostic or fresh attempt; it cannot repair the original result.

## Verification requirements

A map result needs independent checks of:

- The discovered source, actual public SDK execution, attributes and geometry.
- Requested CRS, complete paging or explicitly bounded viewport coverage,
  duplicate detection and matching counts where applicable.
- Visible features, requested colors and a visible matching legend.
- Real pointer interaction with the correct source and feature identity,
  preserving null and empty values in visible details.
- The exact declared start command and browser runtime, including worker,
  module-loading and console failures.

The archived map verifier supplied useful screenshot-pixel, opacity-mutation
and pointer-hit checks. Its aggregate pass alone does not prove full paging,
SDK execution, source identity or geographic correctness. The baseline review
therefore also inspected generated source, service metadata, runtime requests,
full data payloads and screenshots. Initial results and later witness replays
remain separate; neither changes an agent's original attempt.

## Candidate admission

A candidate must address an observed failure or wasted operation with the
smallest useful edit. Freeze its complete skill bundle and version pins before
an independent evaluator supplies untouched ordinary tasks. Use fresh matched
no-skill/current/candidate attempts, then independently reproduce the result on
a different untouched task. Retain it only for higher verified first-pass
success, lower elapsed time, or fewer actual input-plus-output tokens at equal
fidelity, preserving previous passes and neighboring data-only skill routing.
Explicit-skill diagnostics are separate from ordinary first attempts.

Natural-language map controls require their own integration evidence. Their
public entrypoint is `@honua/sdk-js/agent-tools`; source availability or a
reviewed plan does not establish working query, filter or rendering behavior.
No NL map-control execution, approval-completion or all-protocol qualification
is established by this desktop styling baseline.
