# create-honua-app

Scaffold a map application with the [Honua JavaScript SDK](https://github.com/honua-io/honua-sdk-js): Vite,
TypeScript, `@honua/sdk` and `@honua/ui`, with a map on the first `npm run dev`.

```bash
npm create honua-app@alpha my-map
cd my-map
npm install
npm run dev
```

Requires Node.js 22.12 or newer. While version 1 is a prerelease, npm serves it under the `alpha` tag.

## Options

```text
create-honua-app [directory] [options]

  -t, --template <id>   Starter to scaffold (default: vanilla-ts)
      --list-templates  Print the available templates with links to browser editors
      --force           Scaffold into a directory that already has files
  -h, --help            Print usage
  -v, --version         Print the version
```

With `npm create`, pass options after `--`:

```bash
npm create honua-app@alpha my-react-map -- --template react-ts
```

## Which SDK version an application gets

`create-honua-app`, `@honua/sdk` and `@honua/ui` are released together under one version. An application gets exactly
the version of the `create-honua-app` that made it. To make one with another version, name it:
`npm create honua-app@<version>`.

## Templates

| Template | What it shows |
| --- | --- |
| `vanilla-ts` | A map, a filter, a count and a legend that share their state, written as HTML elements. |
| `react-ts` | The same page in React, with a component that reads the shared state through hooks. |

Both read a small GeoJSON file from the application itself, so the first map needs no account, API key or network.

## License

Apache-2.0.
