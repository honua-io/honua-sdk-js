# .NET discovery and paging

All three fresh development sessions returned the 135 expected IDs exactly. Each session used OGC Features on the public Honua .NET SDK, traversed the 181-row collection and filtered null or omitted notes in its own script. All three excluded the empty string. The neutral seat supplied the Honua assemblies, XML API documentation and a generic PowerShell launcher.

| Bundled skills | Elapsed seconds | Shell calls | Failed shell calls | HTTP GETs by status | Input / cached / output tokens | Skill reads |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| None | 64.839 | 8 | 1 | 5 × 200, 1 × 401 | 201080 / 169600 / 1484 | 0 |
| Current | 71.280 | 12 | 2 | 4 × 200, 1 × 401 | 305640 / 245376 / 1727 | 0 |
| Candidate | 503.489 | 14 | 2 | 5 × 200, 1 × 401, 1 × 302 | 310530 / 277632 / 1977 | 0 |

The no-skills and candidate sessions used `GetItemsPagesAsync`. Current requested each offset with `GetItemsAsync` while the response included a next link. The candidate also probed the server root. Command failures were recoverable. The candidate's elapsed time includes a long interval between actions. With one observation per arm, elapsed differences cannot establish a speed effect. No trial recorded a human intervention or a transport reconnect.

The independent compiled C# program resolved the collection by display title and the attribute through public queryables, sent the CQL2 null predicate to the server and followed 45 pages of three. It made 47 HTTP requests and returned 135 matching IDs in 419.67 ms of SDK execution. The .NET GeoServices metadata method takes a known service name. The OGC collection directory supplied anonymous discovery from the server root in these runs. [Reproduction instructions](README.md)
