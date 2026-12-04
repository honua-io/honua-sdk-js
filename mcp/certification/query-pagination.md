# Query pagination certification

The read-only `query-pagination` contract calls the advertised `honua_query_features`
tool with bounded pages. A tool error or a missing feature array fails the contract,
including errors encountered after earlier successful pages. When pagination is
exercised, feature identifiers must be finite numbers or nonempty strings; missing
identifiers cannot count as distinct rows. A non-null cursor must
be a nonempty string; malformed cursors cannot stand in for terminal pages.

The contract reads `structuredContent` when present, otherwise JSON text content.
This shares the payload reader used for published-layer discovery. Malformed structured
content is authoritative and cannot be replaced by valid text. A valid empty feature
array is allowed. A single valid page without a cursor remains explicitly skipped,
because pagination was not exercised.

Reading JSON text does not validate an advertised output schema. The separate
`output-schema` contract and `toolsOutputValidated` counter still require an actual
`outputSchema` and matching `structuredContent`. Standalone tools without those
schemas remain unvalidated there. Strict reference-schema conformance also remains
separate from the target's service-local layer argument adaptation.

Passing pagination checks cursor termination and additional distinct identifiers;
it does not independently certify every attribute, geometry, CRS, filter, or total
count. Task completion still needs verification of the requested data and output.
