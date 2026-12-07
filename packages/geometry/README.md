# @honua/geometry

Curated, tree-shakeable client-side geometry operations (buffer, area,
length, simplify, boolean predicates, union/intersect/difference,
reprojection) wrapping the individual `@turf/*` packages and `proj4`,
typed against the Honua SDK GeoJSON contract.

This package owns the `src/geometry/` source boundary and is assembled from
`@honua/sdk-js` workspace artifacts during the incremental workspace package
extraction tracked in issue #1414.
