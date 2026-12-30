# Public proof record

`changed-shift.json` is an allowlisted, sanitized summary of the independent synthetic verifier's main sequence on the hosted development deployment at revision `c67f860`.

- **Who ran it:** the automated verifier in `scripts/verify-roster.mjs`, using two separately persisted browser profiles.
- **What it is:** a scripted walkthrough of the real app boundary, including real Mastra/Convex workflow resumes and raw read-only inspection.
- **What it is not:** a human participant, a usability study, or evidence of benefit over careful chat.
- **Excluded:** room locators, cookies, invitation tokens, raw workflow snapshots, and private drafts.
- **Reproduce:** `BASE_URL=https://neighborly-hawk-255.convex.site TEST_TARGET=dev EXPECTED_REVISION=<current> pnpm run verify:roster`. This creates fresh synthetic rooms on the approved dev deployment and writes its private evidence outside the public repository.

The human comparison required by O2/O3 remains unobserved.
