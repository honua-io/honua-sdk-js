# Diagnose an existing process job with JavaScript or Python

A colleague reports that an accepted buffer job produced no map. The agent receives the job ID and the installed client language. It must inspect the existing run and return its ID, terminal status, verbatim server message and whether a usable result exists. The ordinary request supplies no skill name, method or diagnosis.

Each disposable deployment holds a buffer that failed because its coordinate reference systems conflicted and a different buffer that succeeded. The compiled .NET example creates both before the trial. An independent reviewer checked the executed public JS or Python call, bound its output to the ticket, and graded it against live readback of both jobs and the healthy polygon. Each diagnosis session faced 11 positive checks and 16 false-success challenges. Challenges include a submission acknowledgement presented as a result, a correct ticket obtained through raw HTTP, and a healthy control with the wrong location. [Grader](dotnet/diagnose.py) · [Verifier challenges](dotnet/diagnosis_controls.py)

The packaged JavaScript skill passed the correctness and routing checks on its fresh incident. It saved 64,216 tokens and took 3.607 seconds longer than current. The preregistered rule required elapsed time and tokens each to hold or improve, with at least one decrease. The release candidate was rejected and evaluation stopped. Python reached the development baseline only.

## Measurements

Each cell gives elapsed seconds and actual input plus output tokens for one fresh session. The current bundle contains six server skills, two JavaScript skills and the qualified .NET job inspection skill. The JavaScript candidate adds one skill. The ledger records the actual input, cached input, output, successful and failed tool calls, observed skill reads, retries and human interventions. Cached input is counted once. [Aggregate ledger](sdk-diagnosis.json)

| Public SDK and incident | No skill | Current bundle | Candidate bundle |
| --- | ---: | ---: | ---: |
| Python development | 35.216 s / 118,578 | 32.331 s / 81,701 | Unmeasured |
| JavaScript development | 27.956 s / 105,847 | 29.083 s / 97,128 | 20.876 s / 58,755 |
| JavaScript selection | 26.347 s / 104,152 | 30.724 s / 107,657 | 30.507 s / 104,236 |
| JavaScript untouched incident | 22.027 s / 79,703 | 46.992 s / 109,638 | 18.914 s / 54,907 |
| JavaScript independent reproduction | 25.633 s / 99,343 | 27.133 s / 116,271 | 24.127 s / 80,471 |
| JavaScript independent test of installable skill | 34.923 s / 170,082 | 30.746 s / 118,213 | 34.353 s / 53,997 |
| .NET diagnosis neighbor | 32.110 s / 135,815 | 23.576 s / 57,993 | 27.036 s / 59,050 |
| JavaScript paging neighbor | 52.750 s / 165,539 | 61.980 s / 59,380 | 32.699 s / 58,691 |

Both Python sessions used the public client and read the failed result. The no-skill session recovered from two failed local commands within its one request. The current Python session opened no skill. The current JavaScript agent opened the .NET skill on development and selection and still returned the correct ticket. The candidate agent opened the JavaScript procedure on both. Compared with current on selection, it used 3,421 fewer tokens and 0.217 fewer seconds. The no-skill selection session finished 4.160 seconds faster than the candidate and used 84 fewer tokens.

The same routing difference appeared on the untouched incident and on independent reproduction. Every arm returned the exact ticket. Against current, the candidate saved 28.078 seconds and 54,731 tokens on the untouched incident, then 3.006 seconds and 35,800 tokens on the reviewer's fresh deployment. The reproduction candidate recovered from a failed local declaration lookup within its single request. There was one session per arm per incident.

Only the independent installable-skill case included the two required release metadata fields. A fresh reviewer verified the installed file digest for each arm. The packaged candidate discovered the intended procedure and read the failed job once with `getOgcProcessJob`. All three arms returned the correct SDK-derived ticket, passed the 11 live checks and rejected all 16 controls. The earlier elapsed-time gain did not repeat on this case. Each case used one session per arm and does not establish a latency effect from metadata.

When the request specified .NET, both installed bundles selected the existing .NET skill. All three sessions passed. With the JavaScript candidate present, the .NET request took 3.460 seconds longer and used 1,057 additional tokens compared with current.

When asked for IDs matching a nullable attribute, both installed bundles selected `connect-data` and fetched two pages. The unaided session recovered from one failed command and used the SDK's IDs-only query. All three returned exactly 162 distinct IDs from 217 source records. The independent verifier accepted a reordered answer and rejected a count alone, a missing last page, a count-preserving duplicate, a distinct ID drawn from the empty-string decoys, and a wrong claimed count. [Paging verifier](../../independent-grade.mjs)

## Candidate construction and evaluation cost

Resource2Skill acquired four pinned sections of public SDK code, types and the terminal-failure example using its static artifact connector and grounding writer. SkillLens represented two verified baseline experiences using its trajectory and step types. A local extraction selected a single public job lookup from those sources. SkillOpt applied one bounded insertion. Fresh agents then received the candidate through ordinary skill discovery. The upstream transformation took 0.3121 seconds and made zero model calls. Preparing the release metadata took another 0.0046 seconds and zero model calls. The 20 diagnosis and three paging sessions consumed 728.039 seconds, 2,182,750 input tokens (1,730,432 cached), and 14,397 output tokens. These figures include every evaluated arm. The ledger lists two failed preparation attempts and the fixture preparation costs separately. Additional author and reviewer time, their tokens and monetary cost are unknown. [Frozen candidate](sdk-diagnosis-candidate.md) · [Source and method revisions](sdk-diagnosis.json)

## Reproduce an incident

1. Follow the [incident fixture and grader instructions](dotnet/DIAGNOSIS.md#reproduce-a-case) to preregister a new projected point and buffer distance, seed the failed job and successful control, and bind their IDs privately. Check the two-job registry before and after each seat.
2. Prepare the frozen JS build or the pinned Python seat image as described in the [seat setup](../../README.md). Obtain package, harness and server revisions and current skill digests from the ledger. The current bundle includes the .NET skill from its [qualified revision](dotnet/DIAGNOSIS.md). To replay the JavaScript candidate, copy that bundle to a separate directory and place the frozen candidate at `inspect-js-process-job/SKILL.md` inside it. For the installable variant insert `release: "2026.1"` and `stages: []` on separate lines in that order immediately before the closing frontmatter delimiter. Compare the file's SHA-256 with the corresponding entry in the ledger's `packageGate`.
3. Write one ordinary support request identifying the failed job, the client-visible loopback origin, the installed SDK language, the four ticket fields and the requirement to preserve the existing job. Freeze its hash and supply the same request, server state and credential in every arm for that case. Substitute `--surface sdk-js --js-build "$js_build"` or `--surface sdk-python` in the linked seat command. Use the authenticated process role and the same model and effort for every arm.
4. Have a fresh reviewer establish from the executed commands and output that the requested public SDK produced the ticket. Bind the review to that session's stream, HTTP receipt and answer hashes. Run the linked grader and its false-success controls while the service is live. Keep all credentials, ticket contents, transcripts and generated code in private storage.
