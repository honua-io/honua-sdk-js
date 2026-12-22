# Checking an SDK change

Start from a clean checkout with the Node version in the CI workflow.

```sh
npm ci
npm run verify
node scripts/check-api.mjs
node scripts/test-installed.mjs
```

The API check follows the export maps of both packages into the built TypeScript
declarations. It checks public names against the server's retired terms, checks
the SDK coverage entry points and records a hash per exported declaration.
For an intentional change, inspect the declaration diff, run
`node scripts/check-api.mjs --write` and commit the reviewed snapshot with the
implementation and consumer tests. TypeScript or bundler upgrades can also
change the generated declaration text. Keep the isolated install check even
when the snapshot stays the same. A declaration can reference an unavailable
dependency without changing its text.

## Interpreting evidence

- The SDK tests use the server's pinned behavior cases under
  `packages/sdk/test/fixtures/sdk-contract`. Refresh the JSON and checksum
  together. Copy `config/retired-terms.v1.json` from the server's `scripts/ci`
  directory when the vocabulary changes.
- `config/sdk-coverage.v1.json` records partial support by canonical Honua key.
  Each claim points to a public export and test file. Read its note before
  depending on an operation. Unlisted capabilities have no claim.
- `config/protocol-certification.v1.json` identifies operations offered for
  release testing. Keep the client version and package names synchronized with
  the package manifests. Historical evidence for a different client cannot
  certify this package.
- Dispatch **Installed SDK candidate smoke** with the server image pinned by
  digest, the full server commit and the UTC cut time. The workflow verifies the
  image revision label and requires the commit to be in server trunk history.
  It loads that commit’s PostGIS seed, then runs an installed consumer against
  admin, FeatureServer, OData and OGC API Features. The smoke test compares the
  seeded FeatureServer object ID with both OData query APIs using the storage
  layer filter. Download `installed-sdk-candidate`
  to see the outcome. A setup failure can occur before a tarball exists.
  Repeat for each supported server baseline and retain the receipts alongside
  the corresponding SDK revision.
- A passing smoke test covers the queries it executes. Additional protocol
  operations, offline recovery, licensed realtime scenarios and UI interactions
  require their own evidence.
