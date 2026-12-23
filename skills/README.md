# Honua JS SDK v1.0 Skills

Slim, compile-gated agent skills verified against built `@honua/sdk` and `@honua/ui` types and custom-element `observedAttributes`.

| Skill | Purpose | Lines | Status |
| --- | --- | ---: | --- |
| [`build-a-map-app`](./build-a-map-app/SKILL.md) | `honua.mount()`, live `setVisualization()`, `<honua-map>` overlays & click events, local/remote sources | <= 100 | `verified-offline` |
| [`build-a-dashboard`](./build-a-dashboard/SKILL.md) | Linked `<honua-exploration>` dashboards, vanilla TS `ExplorationContext`, pinned filters, alerts, React hooks | <= 100 | `verified-offline` |
| [`connect-data`](./connect-data/SKILL.md) | Local & remote sources, `@honua/sdk/geometry` & `/routing`, GeoParquet 2.0, atomic `applyEdits` & 409 receipts | <= 100 | `verified-offline` |
| [`interactive-gis-apps`](./interactive-gis-apps/SKILL.md) | Live/offline `stream.push()` + dual-zone geofencing, spatial screening, draft-preserving editable inspectors | <= 100 | `verified-offline` |
| [`migrate-a-map-app`](./migrate-a-map-app/SKILL.md) | Requirements-first modernization of imperative web-mapping apps to declarative `@honua/sdk` + `@honua/ui` | <= 100 | `verified-offline` |

Every skill is enforced in CI by `packages/ui/test/skills-compile-gate.test.ts`:
- `<= 100` lines per skill
- `0` `doc-test=skip` escapes, `0` `as any`, `0` legacy wire terms
- 100% of fenced `ts`/`tsx` snippets compile strictly via `ts.createProgram`
- 100% of `<honua-*>` tags and attributes validate against `HONUA_ELEMENT_ATTRIBUTES`

## CLI (`honua-skills`)

`@honua/sdk` ships a zero-MCP `honua-skills` CLI:

```bash
npx --package @honua/sdk honua-skills list  # list bundled skills and descriptions
npx --package @honua/sdk honua-skills print build-a-map-app  # print a skill to stdout
npx --package @honua/sdk honua-skills install  # copy skills into .agents/skills/honua-sdk-js/
npx --package @honua/sdk honua-skills install ./my-skills  # copy skills into a custom directory
```
