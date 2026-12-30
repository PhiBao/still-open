# Hackathon log

- **Project:** Still Open
- **Event:** Build Break
- **What it does:** Keeps a volunteer's typed answer attached to the question it was given for when an organizer later changes the proposed shift.
- **Live app:** not deployed
- **Repo:** none
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** @convex-dev/static-hosting
- **Partner stack:** convex, mastra
- **Convex features:** queries, mutations, actions, HTTP actions
- **Auth:** none
- **AI models:** none yet
- **Started:** 2026-12-30T21:43:41Z
- **Last updated:** 2026-12-30T22:00:00Z

## Partner evidence

- **Convex:** schema, indexes, internal queries and mutations, HTTP actions, Node actions, local deployment and static-hosting component (`convex/schema.ts`, `convex/decisions.ts`, `convex/commands.ts`, `convex/http.ts`, `convex/convex.config.ts`).
- **Mastra:** registered workflow with two suspended human steps, storage version 1, durable checkpoint persistence and resume (`convex/lib/turn.ts`, `convex/workflow.ts`, `convex/commands.ts`).

## Log

- **2026-12-30T21:43:41Z** — Started a fresh solo Build Break Week 3 project after Gate 2 approval. Established the local package configuration and an intentionally non-interactive status page. No deployment, transcriptions or participant observations yet.
- **2026-12-30T21:51:10Z** — Proved the Mastra 1.91.0 human-decision workflow can suspend in one Convex Node action process and resume from a validated, server-only Convex checkpoint in a fresh process. Verified an old reply enters the separate change-review suspension, an uncommitted resume is invisible, wrong-step and missing-state requests are refused, and two competing review commits yield one winner (`convex/lib/turn.ts`, `convex/checkpoints.ts`, `convex/workflow.ts`, `scripts/checkpoint.mjs`). This ran on the local Convex backend, not a hosted URL. Snapshot observations were 659, 991 and 1,118 bytes. No speech provider or public participant has been used.
- **2026-12-30T22:00:00Z** — Built the first complete two-seat exercise on the local Convex backend and Vite: first-party browser session, one-use invitation, two shift rows, hold/defer/answer, Mastra review suspension, save refusal after a change, fresh offer, independent return and ending. Local Playwright checks passed for seat return, duplicate claim refusal, unchanged-row independence and the Friday → Saturday → Sunday correction (`tests/access.spec.ts`, `tests/journey.spec.ts`). These are local browser observations, not a hosted deployment or human comparison.
