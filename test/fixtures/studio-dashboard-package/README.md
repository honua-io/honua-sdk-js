# Dashboard package handoff fixtures

Inputs for `test/studio/dashboard-package-authoring.test.ts`.

| Fixture | What it proves |
| --- | --- |
| `authored.v1.json` | The exact bytes `serializeDashboardPackage` writes for the dashboard the test authors with the helpers. A read-only consumer gets these bytes back unchanged. |
| `additive-fields.v1.json` | Unknown additive properties (`refreshIntervalSeconds`, a widget `accent`) and non-canonical whitespace survive a read byte for byte. |
| `unknown-format.v2.json` | A format this SDK does not write fails closed with `unsupported-format` and is never rewritten. |
