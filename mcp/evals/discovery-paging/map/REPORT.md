# Map composition and styling

All six first-attempt JavaScript SDK apps passed on desktop and mobile. Each displayed the requested two feature colors and legend. A real click or tap opened the correct feature ID and exact note for recorded, null and empty values. All three arms passed both cases. The map skill was identical in the two installed bundles. These trials give no fidelity reason to edit it.

## Generation and verification

| Case | Skills | Generation seconds | Input tokens | Cached input | Output tokens | Tool calls / failed | Fixture calls in generation | Verified features, desktop / mobile |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Development | None | 215.570 | 370,977 | 347,136 | 8,916 | 12 / 2 | 9 | 7 / 7 |
| Development | Current | 577.952 | 932,010 | 890,112 | 8,679 | 28 / 6 | 29 | 7 / 7 |
| Development | Candidate | 214.715 | 412,994 | 369,280 | 6,910 | 22 / 4 | 10 | 8 / 8 |
| Untouched | None | 184.379 | 435,251 | 379,392 | 7,221 | 14 / 5 | 12 | 7 / 7 |
| Untouched | Current | 308.168 | 1,087,455 | 1,044,864 | 11,029 | 33 / 7 | 28 | 6 / 6 |
| Untouched | Candidate | 582.251 | 396,947 | 352,256 | 6,477 | 17 / 4 | 10 | 8 / 7 |

The six sessions used 3,635,634 input tokens, including 3,383,040 cached input tokens, and 49,232 output tokens. The CLI supplied no billed dollar amount. It reported zero session errors, reconnects or human interventions. Each model recovered from its own failed tool calls. Candidate used fewer input and output tokens than current in both cases. Its elapsed time was lower on development and higher on the untouched case. There was one sample per cell and the unchanged map skill was present in both installed arms.

Each seat started in a clean workspace with the frozen public SDK. All six generated servers used public SDK methods to access the service. Replay logs recorded either GeoServices feature page requests or gRPC feature queries. All submitted JavaScript passed syntax checking, all four declared build commands succeeded, and all six apps started via `npm start`. The held-out map used different request wording and a separately deployed fixture of 201 features, following a development case of 181. Both requests were frozen before opening the submitted apps. The held-out deployment was previously used for the separate paging task.

## Browser evidence

Playwright ran Chromium with a 1280 × 800 mouse viewport and a 390 × 844 touchscreen viewport. The host oracle supplied feature IDs and notes. The verifier found color components in screenshot pixels, checked the legend and calibrated screen positions from real point selections and the fixture's coordinate rule. It then predicted an unclicked feature's position, clicked or tapped the visible point there and checked the resulting feature ID and displayed value. Every viewport passed the independent feature check, distinguished recorded, missing and empty notes, fit the horizontal viewport and generated zero uncaught page errors.

An opacity mutation hid the map in all twelve views. Its bounds stayed intact, and clicking the invisible marker still returned the correct ID and note in all twelve. The pixels at the independently checked features disappeared in all twelve, so the visible-feature check rejected the mutation. A loaded page and functioning pointer handler alone would have accepted it.

Three earlier generic map submissions also passed the image and pointer checks on both viewports. Their original request did not prescribe colors or distinct labels for null and empty notes. Both earlier installed map sessions read `build-a-map-app` and `connect-data`. In the six new styling sessions all four installed seats read both skills, and neither control read a skill. In four successful installed development and held-out ID-only neighbor sessions, only `connect-data` was read. Neighbor evidence also includes two successful control sessions, one control that exited with an error and one candidate setup failure. An earlier generic map candidate also had one setup failure.

Raw app sources, observations, outputs and browser logs stay in private state. Network policy blocked third-party tile requests during verification. The result covers the fixture layer, its styling, the listed interactions and the two viewport sizes. Basemap quality, physical devices and full-layer feature completeness were outside the browser checks. The feature counts in the table are distinct verified IDs within each view.

## Replay failures and recovery

Three early generic replays failed while cleaning up Docker-created mount directories. Four preliminary replay starts encountered an exhausted Docker subnet pool. During a concurrent preliminary styled replay, ten of twelve viewports timed out navigating through a per-request Docker process. The final runner precreates the mount points as the host user, uses the seat helper's private /28 network, and reuses a persistent HTTP relay. The three generic apps and the six styled apps were replayed on their original submissions. Browser tooling repairs required zero new model generations.

During verifier calibration, a background-only SVG hid separately drawn HTML markers, a legend matcher misclassified the word “nonempty,” and a hidden map retained unrelated swatch-colored pixels. The final verifier selects the map container, reads the color's associated legend text and checks the exact pixels at source-identified hits. The same final checks apply to each arm.

The [preregistered protocol](PROTOCOL.md), [browser checks](browser.cjs), [build and replay driver](replay.py) and [content-free measurements](evidence.json) accompany this report.
