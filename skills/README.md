# Honua JS SDK skills

Short instructions for a coding agent that builds an app with `@honua/sdk` and `@honua/ui`.

| Skill | What it teaches |
| --- | --- |
| [`connect-data`](./connect-data/SKILL.md) | Find a Layer and its fields, sign in, read every row, ask the server for totals, edit and check the result |
| [`build-a-map-app`](./build-a-map-app/SKILL.md) | Mount a map or use `<honua-map>`, react to clicks, restyle, filter and say when only a part is shown |
| [`build-a-dashboard`](./build-a-dashboard/SKILL.md) | Linked totals, charts, a table and filters in one `<honua-exploration>`, from HTML, TypeScript or React |
| [`interactive-gis-apps`](./interactive-gis-apps/SKILL.md) | Story maps, live changes, alerts for zones, a selection panel and `<honua-editor>` |
| [`migrate-a-map-app`](./migrate-a-map-app/SKILL.md) | Rebuild an older web map app from its requirements and compare the rows and totals |

Each skill works on its own and has at most 100 lines. No skill names a server, a Layer number or a field: the reader takes them from their own server.

## Checks

- `packages/ui/test/skills-compile-gate.test.ts` compiles every snippet against the source, checks every element and attribute, and requires each skill to say how to install, sign in, inspect, read every row and check the result.
- `packages/ui/test/live/skills.server.test.ts` takes the skills out of the packed SDK, compiles them against the packed packages and runs every snippet and command against a seeded server. It compares the answers with values computed in the database. A snippet that no test runs is a failure.

These checks show that the instructions are correct. They do not measure how much a skill helps an agent.

## CLI (`honua-skills`)

```bash
npx --package @honua/sdk honua-skills list  # list bundled skills and descriptions
npx --package @honua/sdk honua-skills print build-a-map-app  # print a skill to stdout
npx --package @honua/sdk honua-skills install  # copy skills into .agents/skills/honua-sdk-js/
npx --package @honua/sdk honua-skills install ./my-skills  # copy skills into a custom directory
```
