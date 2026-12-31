# Still Open

**An answer belongs to the question it was given for.**

Still Open lets a volunteer answer a spoken or typed shift question in their own time. If the organizer changes the shift while they are away, the earlier answer stays attached to the earlier wording. The changed question needs a fresh answer before the roster can show it as covered.

## Try it

**Live development app:** https://neighborly-hawk-255.convex.site

This is a hosted development deployment, not the final submitted production release. No account or microphone is required. It uses fictional shifts and expires rooms automatically.

### Try it in 60 seconds

1. Open the live app and choose **Try both roles**.
2. Add a shift such as **Doors** — “Can you cover Friday evening?”
3. Switch to **Act as volunteer**. Type a private note, optionally choose **Keep this draft on this device**, and choose **I’ll answer later**.
4. Switch back to **Act as organizer** and choose **Change this shift**. Change Friday to Saturday and share the changed question.
5. Switch to **Act as volunteer**. Answering is disarmed until you deliberately review the earlier and current label and wording and choose **I’ve read request 2 — continue**. The earlier request and the current request are both visible. Choose **Send my earlier yes for request 1 only**. It appears under request 1 and cannot cover request 2.
6. Decline the current wording with a correction, switch to organizer, offer a different wording, answer yes to the new request, and save it as covered.
7. Switch back to volunteer and verify the exact request number and wording that was saved.

**Technical scope:** the hosted deployment is verified with scripted, separately persisted browser profiles and direct state checks. The evidence below covers the correction path and its safeguards.

## What it is for

A volunteer committee often makes a decision in a meeting and changes the plan afterwards. A person who contributes by typing can lose the chance to answer, or worse, have an old “yes” treated as agreement to a changed plan.

Still Open protects one small part of that problem: the shared decision record. The participant chooses whether the room waits or they answer later. Only an organizer’s short, deliberately checked proposal is transcribed. The record keeps every version separate, and the server rejects stale confirmations even if two people act at once. It does not capture meetings, infer consent from text or speech, or control promises made in other channels.

The working hypothesis comes from [CommunicationFIRST’s AAC-authored meeting guidance](https://communicationfirst.org/best-practices-for-online-meetings/) and the prior [COMPA](https://cs.cmu.edu/~jbigham/pubs/pdfs/2024/compa.pdf) prototype. COMPA already links delayed replies to speech; Still Open focuses on what happens when the decision changes after the reply was composed.

## How revisions stay separate

![State diagram of one shift across request 1 on Friday, request 2 on Saturday, and request 3 on Friday. An earlier-only yes stays on request 1; a correction leaves request 2 open; only a fresh yes on request 3 can become covered.](docs/revision-flow.png)

The diagram is the rule the app enforces. A changed label or wording creates a new request, even when the words later return to Friday. An earlier-only yes stays under its original request. A correction leaves the current request open. Only a fresh yes for the current request can be saved as covered. Declining or withdrawing leaves the row unfilled, and a re-ask creates another request. The server checks the exact request, reply and placement before committing a save; stale confirmations are refused.

[Diagram source](docs/revision-flow.html) · [SVG](docs/revision-flow.svg)

## Live screens

The changed-question gate shows both versions together and removes the old answer controls until the volunteer deliberately reviews request 2.

![Changed-question gate showing request 1 on Friday beside request 2 on Saturday, with a deliberate review button.](docs/screenshots/changed-question.png)

After the correction and a fresh yes, the history keeps each request and its outcome separate.

![History showing an earlier yes for request 1, a correction on request 2, and a saved yes for request 3.](docs/screenshots/history.png)

More screens: [home](docs/screenshots/home.png) · [correction choice](docs/screenshots/correction-choice.png) · [covered](docs/screenshots/covered.png)

## Current features

- One private shared exercise with an organizer and one volunteer seat
- A practice room where one person controls both seats
- One-use, expiring invitations; returning in the same browser preserves the seat
- Two independent shift rows
- Typed proposals and optional one-question speech capture with private editing before sharing
- A changed label or wording disarms old answer controls and requires a deliberate review of both versions
- Please wait, answer later, current answer, earlier-only answer, decline, correction, withdrawal and fresh offer
- A current yes, no or correction resolves only the matching hold atomically; a separate release remains reachable during review and after reconnect
- A note cannot be silently dropped by a plain yes: send it as a correction and leave the row open, or explicitly set it aside and accept the whole shift
- Withdrawal is visible on both seats, marks an earlier save as past, and leads to a fresh re-ask
- Erasing an exercise clears connected seats and retained room drafts; transient offline errors preserve work
- A private same-browser “Continue your exercise” path without exposing shift details on Home
- Mastra-suspended decision runs with server-only Convex checkpoints
- Convex mutations that reject stale revisions, wrong-step workflow results and reused request identifiers
- Opt-in device-only drafts that never follow a changed revision
- History showing the original label and wording, every answer, correction, withdrawal and placement
- Explicit end-and-erase action and automatic room expiry

## Hackathon relevance

Built for **Build Break**, Week 3, open category. The app uses Convex and the partner stack Mastra. There is no separate partner-track entry.

- **Convex:** schema, indexes, queries, mutations, HTTP actions, Node actions, local and cloud deployments, and static hosting (`convex/schema.ts`, `convex/decisions.ts`, `convex/commands.ts`, `convex/http.ts`, `convex/convex.config.ts`).
- **Mastra:** registered workflow with two suspendable review steps, storage version 1, persisted checkpoints and restore across fresh processes (`convex/lib/turn.ts`, `convex/workflow.ts`, `convex/commands.ts`).
- **Deepgram:** optional Nova-3 transcription of one checked proposal. The request includes `mip_opt_out=true`; no recordings are archived by the app. Deepgram is not an event partner and does not count toward the partner requirement.

## Verification

Local and hosted-development checks are recorded in the private event notes, not in this public repository. Publicly reproducible commands are listed below.

- `pnpm run check`: strict TypeScript checks and unit tests
- `pnpm run build`: production frontend build
- `pnpm run proof:checkpoint`: local Mastra checkpoint proof; select a local Convex deployment in `.env.local` first, and the script starts and stops the local backend itself
- `BASE_URL=... TEST_TARGET=dev EXPECTED_REVISION=... pnpm run verify:roster`: independent synthetic roster verification against an approved deployment
- `BASE_URL=... pnpm exec playwright test`: browser checks for seat access, correction journey, draft privacy and disabled-speech fallback

Observed so far:

- Fresh-process Mastra suspend → restore → second suspension → restore with one race winner, bounded snapshots, and rejection of missing or wrong-step attempts.
- Hosted development access check: persistent profiles returned to their seats, a duplicate invitation was refused, and unknown `/api/` paths returned 404.
- Hosted development synthetic journey: Friday → Saturday → restored Friday required fresh acceptance; an untouched covered shift stayed covered; stale saves were refused.
- Hosted improvement checks: changed-question gate (including label-only and a second edit during review), wait → yes/no/defer/earlier-only paths, qualified-note choice, withdrawal before and after save, re-ask, eight-version limit, erase propagation and same-browser return.
- Draft privacy: a saved sentinel stayed in local browser storage, never appeared in the server view or request bodies, and did not carry into a changed revision.
- Real speech route check: one public documentation audio sample returned editable transcript text from Nova-3 on the hosted development deployment.
- The checked scope is the technical path: role isolation, versioned state, stale-write refusal, hold release, correction handling, withdrawal, erasure and deterministic UI behavior.

## Running locally

Requirements: Node 24, pnpm 11, Git, and a Convex account or local Convex deployment.

```bash
pnpm install --frozen-lockfile
pnpm run dev
```

Create a local Convex deployment with `pnpm exec convex dev --once --configure new --dev-deployment local`, then run `pnpm run dev` in another terminal. The Vite dev server proxies `/api` to the local Convex HTTP port; set `APP_ORIGIN=http://127.0.0.1:5173` on the local deployment.

Copy `.env.example` to an ignored `.env.local` or set the names in the deployment dashboard. Never commit values or put a provider key in a `VITE_*` variable.

| Name | Use |
|---|---|
| `CONVEX_DEPLOYMENT` | CLI-selected development deployment |
| `VITE_CONVEX_URL` | Public Convex client URL |
| `VITE_BUILD_REVISION` | Optional frontend build identifier |
| `APP_ORIGIN` | Optional same-origin override for local proxying |
| `BUILD_REVISION` | Server health/build identifier |
| `SPEECH_ENABLED` | `true` only after speech credit and opt-out settings are checked |
| `SPEECH_BUDGET_MICRO_USD` | Hard deployment speech reservation cap |
| `SPEECH_MAX_MICRO_USD_PER_REQUEST` | Conservative per-request reservation |
| `DEEPGRAM_API_KEY` | Server-only Deepgram key |
| `BASE_URL`, `TEST_TARGET`, `EXPECTED_REVISION`, `RUN_DIR` | Test/verifier harness only |

## Architecture

- React 19 + Vite + TypeScript frontend served by `@convex-dev/static-hosting`.
- Convex database and functions own access, versioning, events, idempotency, placement and speech reservations.
- Mastra 1.91.0 runs inside Convex Node actions. A per-invocation in-memory store is only working state; the validated snapshot is committed in the same Convex mutation as the product transition. No generic runtime storage route or deployment key is exposed.
- Each published revision starts a fresh suspended Mastra run with earlier revision IDs in its immutable input. An old reply therefore enters a fresh review suspension; it cannot become current agreement.
- Deepgram is called only from a server action with a canonical 16 kHz mono 16-bit WAV. Audio is limited to 20 seconds, one deliberate organizer utterance and no archive.
- Browser sessions are first-party, HTTP-only, same-origin cookies. No third-party identity provider is used. A browser profile is the seat; clearing it cannot recover a seat by link alone.

## Known limitations and risks

- **Scope:** technical prototype for short volunteer shift questions; not a general meeting or consent platform.
- **Added confirmation can be burdensome.** If careful chat gives the same outcome with less work, the product should lose that comparison.
- **The shared record is not the world.** Promises made elsewhere still need to be honored elsewhere.
- **Browser-bound seats.** Losing a browser profile loses the seat. There is no identity verification.
- **Finite development credits and quotas.** Convex Free limits are shared; speech reserves against a configured cap. No production deployment is implied by this development URL.
- **Speech verification is partial.** The API route was checked with a public sample; a real microphone and provider dashboard logs remain unverified.
- **Not for consequential decisions.** Do not use for medical, legal, employment, financial or other high-stakes consent.

## Provenance and AI use

All application code, interface styling, copy and favicon were created fresh during Build Break Week 3 after the event launch date. The project uses open-source dependencies recorded in `package.json` and `pnpm-lock.yaml`; no competitor code, starter template, third-party brand assets or prior founder project was reused. AI coding assistance built the application from the approved discovery and build notes. The actual external model used for proposals is Deepgram Nova-3 when speech is enabled; no language model generates decisions or replies. See `THIRD_PARTY_NOTICES.md` and `hackathon.md`.
