# Hackathon log

- **Project:** Still Open
- **Event:** Build Break
- **What it does:** Keeps a volunteer's typed answer attached to the question it was given for when an organizer later changes the proposed shift.
- **Live app:** https://neighborly-hawk-255.convex.site
- **Repo:** https://github.com/PhiBao/still-open
- **Frontend:** Convex static hosting
- **Convex deployment:** https://neighborly-hawk-255.convex.cloud
- **Components:** @convex-dev/static-hosting
- **Partner stack:** convex, mastra
- **Convex features:** queries, mutations, actions, HTTP actions
- **Auth:** none
- **AI models:** Deepgram Nova-3 is wired for optional checked speech; voice is disabled in the current deployment and has not been called yet.
- **Started:** 2026-12-30T21:43:41Z
- **Last updated:** 2026-12-31T03:00:00Z

## Partner evidence

- **Convex:** schema, indexes, internal queries and mutations, HTTP actions, Node actions, local deployment and static-hosting component (`convex/schema.ts`, `convex/decisions.ts`, `convex/commands.ts`, `convex/http.ts`, `convex/convex.config.ts`).
- **Mastra:** registered workflow with two suspended review steps, storage version 1, durable checkpoint persistence and resume (`convex/lib/turn.ts`, `convex/workflow.ts`, `convex/commands.ts`).

## Log

- **2026-12-30T21:43:41Z** — Started a fresh solo Build Break Week 3 project after Gate 2 approval. Established the local package configuration and an intentionally non-interactive status page. No deployment or transcriptions yet.
- **2026-12-30T21:51:10Z** — Proved the Mastra 1.91.0 decision workflow can suspend in one Convex Node action process and resume from a validated, server-only Convex checkpoint in a fresh process. Verified an old reply enters the separate change-review suspension, an uncommitted resume is invisible, wrong-step and missing-state requests are refused, and two competing review commits yield one winner (`convex/lib/turn.ts`, `convex/checkpoints.ts`, `convex/workflow.ts`, `scripts/checkpoint.mjs`). This ran on the local Convex backend, not a hosted URL. Snapshot observations were 659, 991 and 1,118 bytes.
- **2026-12-30T22:00:00Z** — Built the first complete two-seat exercise on the local Convex backend and Vite: first-party browser session, one-use invitation, two shift rows, hold/defer/answer, Mastra review suspension, save refusal after a change, fresh offer, independent return and ending. Local Playwright checks passed for seat return, duplicate claim refusal, unchanged-row independence and the Friday → Saturday → Sunday correction (`tests/access.spec.ts`, `tests/journey.spec.ts`). These are local browser observations.
- **2026-12-30T22:02:00Z** — Added the optional one-question speech capture and editorial flow with canonical 16 kHz mono WAV validation, server-side usage reservation and a server-only Deepgram Nova-3 request with `mip_opt_out=true` (`src/SpeechCapture.tsx`, `shared/wav.ts`, `convex/http.ts`, `convex/speech.ts`, `convex/decisions.ts`). Voice is disabled here: no API key has been configured, no audio has been sent, and no transcription has been observed. Typed entry remains the tested fallback.
- **2026-12-30T22:02:00Z** — Added an independent scripted verifier using separate persistent browser profiles and the read-only `inspect:room` query. Local run passed for the Friday → Saturday → restored Friday case, an untouched covered row, hold/release, duplicate retry, an edit after placement, and an overlapping save/edit (`scripts/verify-roster.mjs`, `convex/inspect.ts`). Local draft-privacy and disabled-speech checks also passed (`tests/privacy.spec.ts`, `tests/speech.spec.ts`).
- **2026-12-30T22:03:00Z** — Deployed the private two-seat exercise to the development Convex deployment and Convex static hosting. On the hosted HTTPS site, persistent browser profiles returned to their own seats after closure, a duplicate invitation was refused, and unknown `/api/` paths returned 404 instead of the app shell. Four local browser checks were repeated against that hosted dev site and passed; the independent verifier also passed there for the same scripted sequences (`tests/*.spec.ts`, `scripts/verify-roster.mjs`). This is a development deployment.
- **2026-12-30T22:38:00Z** — Enabled the bounded Deepgram speech route on the development deployment using the founder-provided key without exposing it. One public documentation audio sample, trimmed to a five-second 16 kHz mono WAV, returned editable transcript text through the hosted `/api/speech` route. This verified the server integration and budget reservation path; browser microphone capture and provider dashboard logs were not independently checked.
- **2026-12-30T22:39:00Z** — Added a public README and original open-bracket favicon, then created the public repository.
- **2026-12-30T22:40:00Z** — Added `proof/changed-shift.json`, a sanitized public record of the hosted development scripted walkthrough, and replaced the home-page fixed illustration with that observed three-request sequence (`src/App.tsx`, `proof/README.md`, `proof/changed-shift.json`).
- **2026-12-30T23:19:00Z** — Added bounded hourly cleanup for expired exercises and sessions (`convex/cleanup.ts`, `convex/crons.ts`). Hosted checks passed for the scripted two-profile walkthrough, automated serious/critical WCAG A/AA scan on home and practice states at desktop/mobile widths, no horizontal overflow at 390 px or 320 px, and end-and-erase removing access to the return path (`tests/journey.spec.ts`, `tests/reading.spec.ts`, `tests/lifetime.spec.ts`).
- **2026-12-31T00:15:00Z** — Implemented Gate 2.5 fixes P0.1, P0.2, P0.3, P1.5, P1.6 and P2.7: changed-question review gate; atomic matching-hold resolution with persistent release; explicit correction/whole-shift choice for notes; visible withdrawal with past-save marking and re-ask; erase propagation and draft expiry/cleanup; same-browser return link. Hosted dev checks passed for all ten improvement scenarios plus the existing access, journey, privacy, speech-fallback, reading/axe and lifetime checks; independent verifier passed with wait-resolved and correction-left-open sequences (`tests/improvements.spec.ts`, `scripts/verify-roster.mjs`).
- **2026-12-31T02:22:00Z** — Refocused the public README, home example and proof record on the verified technical behavior and scripted checks.
- **2026-12-31T02:42:00Z** — Refreshed the sanitized proof record at `c1f1b9f` after the blind review. Independent verifier passed 12 checks on the hosted dev deployment, including deliberate revision mismatch, stale-save refusal, fresh acceptance, wait resolution and correction-left-open; UI suite passed 10 review-improvement checks at `c929b7c` (`proof/changed-shift.json`, `scripts/verify-roster.mjs`, `tests/improvements.spec.ts`).
- **2026-12-31T02:44:00Z** — Generated a 128-second 1920×1080 narrated product demo with burned subtitles and scripted live-app walkthrough (`open-video-demo/videos/still-open`, QA PASS); local deliverable copied to the private build folder, not uploaded to a video host.
- **2026-12-31T03:00:00Z** — Added a Diagram Design request-revision state machine and five live-app screenshots to the README (`docs/revision-flow.html`, `.svg`, `.png`; `docs/screenshots/*.png`). The diagram shows earlier-only yes, correction-left-open, identical-wording new request, fresh yes, covered and unfilled outcomes.
