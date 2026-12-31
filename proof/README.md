# Public proof record

`changed-shift.json` is an allowlisted, sanitized summary of the independent scripted verifier's main sequence on the hosted development deployment at revision `c1f1b9f` (observed 2026-12-31 02:27 UTC).

- **Who ran it:** the automated verifier in `scripts/verify-roster.mjs`, using two separately persisted browser profiles.
- **What it is:** a scripted walkthrough of the real app boundary, including real Mastra/Convex workflow resumes and raw read-only inspection.
- **Scope:** technical correction path only, verified with separate persistent browser profiles.
- **Excluded:** room locators, cookies, invitation tokens, raw workflow snapshots, and private drafts.
- **Reproduce:** `BASE_URL=https://neighborly-hawk-255.convex.site TEST_TARGET=dev EXPECTED_REVISION=<current> pnpm run verify:roster`. This creates fresh scripted rooms on the approved dev deployment and writes its private evidence outside the public repository.
