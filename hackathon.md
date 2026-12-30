# Hackathon log

- **Project:** Still Open
- **Event:** Build Break
- **What it does:** Keeps a volunteer's typed answer attached to the question it was given for when an organizer later changes the proposed shift.
- **Live app:** not deployed
- **Repo:** none
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** none
- **Partner stack:** none yet
- **Convex features:** none yet
- **Auth:** none
- **AI models:** none yet
- **Started:** 2026-12-30T21:43:41Z
- **Last updated:** 2026-12-30T21:43:41Z

## Partner evidence

- **Convex:** planned for the shared roster and durable checkpoints; no functions yet.
- **Mastra:** planned for suspended human-decision runs; no integration yet.

## Log

- **2026-12-30T21:43:41Z** — Started a fresh solo Build Break Week 3 project after Gate 2 approval. Established the local package configuration and an intentionally non-interactive status page. No deployment, transcriptions or participant observations yet.
- **2026-12-30T21:51:10Z** — Proved the Mastra 1.91.0 human-decision workflow can suspend in one Convex Node action process and resume from a validated, server-only Convex checkpoint in a fresh process. Verified an old reply enters the separate change-review suspension, an uncommitted resume is invisible, wrong-step and missing-state requests are refused, and two competing review commits yield one winner (`convex/lib/turn.ts`, `convex/checkpoints.ts`, `convex/workflow.ts`, `scripts/checkpoint.mjs`). This ran on the local Convex backend, not a hosted URL. Snapshot observations were 659, 991 and 1,118 bytes. No speech provider or public participant has been used.
