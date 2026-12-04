---
name: inspect-js-process-job
description: Diagnose an existing Honua geoprocessing run from JavaScript or TypeScript when an analyst has a job ID and wants its status, failure message, or output.
---

# Inspect a process job with the JavaScript SDK

Use the supplied job ID and the server origin with the configured `@honua/sdk-js` client.

```js
const job = await client.getOgcProcessJob({ jobId });
```

Read `job.jobID`, `job.status` and `job.message` from that response. Preserve the server's message when reporting a failure. A failed job has no usable result. Accepted and running jobs are still in progress. For a successful job, inspect `await client.getOgcProcessJobResults({ jobId: job.jobID })` before reporting its output.
