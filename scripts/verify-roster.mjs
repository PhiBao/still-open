#!/usr/bin/env node
/**
 * Independent roster verifier for O1. It creates fresh synthetic exercises through
 * the app's HTTP boundary in separate persistent browser profiles, then reads the
 * raw Convex records through the read-only internal inspect:room query.
 *
 * Never put cookies, room locators, invitation tokens or private drafts in evidence.
 */
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const baseURL = process.env.BASE_URL;
const target = process.env.TEST_TARGET;
if (!baseURL) throw new Error("Set BASE_URL to the explicitly approved target.");
if (!target || !["local", "dev", "prod"].includes(target)) {
  throw new Error("Set TEST_TARGET to local, dev or prod. This verifier never infers a target.");
}
const origin = new URL(baseURL).origin;
const root = process.cwd();
const convexBin = resolve(root, "node_modules/.bin/convex");
const runDir = process.env.RUN_DIR
  ? resolve(process.env.RUN_DIR)
  : resolve(
      root,
      "../common/discovery/buildbreak-2026-week-3/build/evidence",
      `o1-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`,
    );

const headers = {
  Origin: origin,
  "Content-Type": "application/json",
  "x-still-open-client": "web",
};
const profileDirs = [];
const observations = {
  startedAt: new Date().toISOString(),
  target,
  baseURL,
  checks: {},
  sequences: {},
  misses: [],
  exclusions: [],
};
let passed = false;

function fail(message) {
  observations.misses.push(message);
  throw new Error(message);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function profileDir(label) {
  const dir = mkdtempSync(join(tmpdir(), `still-open-verify-${label}-`));
  profileDirs.push(dir);
  return dir;
}

async function openProfile(dir) {
  return chromium.launchPersistentContext(dir, { baseURL, headless: true });
}

async function post(api, path, data) {
  const response = await api.post(path, { headers, data });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = { ok: false, error: { code: "non-json", message: "Response was not JSON." } };
  }
  return { status: response.status(), ...payload };
}

async function command(api, locator, body, requestId = randomUUID()) {
  return await post(api, "/api/commands", { locator, requestId, ...body });
}

async function view(api, locator) {
  return await post(api, "/api/rooms/view", { locator });
}

async function startPair(label) {
  const ownerDir = profileDir(`${label}-owner`);
  const volunteerDir = profileDir(`${label}-volunteer`);
  const owner = await openProfile(ownerDir);
  const volunteer = await openProfile(volunteerDir);
  const start = await post(owner.request, "/api/rooms", { mode: "shared" });
  assert(start.ok, `${label}: could not create room`);
  const locator = start.locator;
  const invite = await post(owner.request, "/api/invites", { locator });
  assert(invite.ok, `${label}: could not create invite`);
  const join = await post(volunteer.request, "/api/invites/redeem", { locator, token: invite.token });
  assert(join.ok && join.role === "volunteer", `${label}: volunteer could not join`);
  return { ownerDir, volunteerDir, owner, volunteer, locator };
}

async function reopen(pair) {
  await pair.owner.close();
  await pair.volunteer.close();
  pair.owner = await openProfile(pair.ownerDir);
  pair.volunteer = await openProfile(pair.volunteerDir);
  const ownerView = await view(pair.owner.request, pair.locator);
  const volunteerView = await view(pair.volunteer.request, pair.locator);
  assert(ownerView.ok && ownerView.view.role === "organizer", "owner did not return to organizer seat");
  assert(volunteerView.ok && volunteerView.view.role === "volunteer", "volunteer did not return to volunteer seat");
  return { ownerView: ownerView.view, volunteerView: volunteerView.view };
}

function inspect(locator) {
  const args = ["run"];
  if (process.env.CONVEX_RUN_DEPLOYMENT) args.push("--deployment", process.env.CONVEX_RUN_DEPLOYMENT);
  args.push("inspect:room", JSON.stringify({ locator }));
  const result = spawnSync(convexBin, args, { cwd: root, encoding: "utf8", timeout: 60_000 });
  if (result.status !== 0) {
    throw new Error("Raw internal inspect failed. Check the selected Convex deployment matches BASE_URL.");
  }
  try {
    return JSON.parse(result.stdout.trim());
  } catch {
    throw new Error("Raw internal inspect did not return JSON.");
  }
}

function checkRaw(raw, label) {
  assert(raw && raw.room, `${label}: raw room missing`);
  const events = raw.events;
  assert(events.length === raw.room.changeCounter, `${label}: change counter does not equal committed event count`);
  events.forEach((event, index) => {
    assert(event.ordinal === index, `${label}: event ordinal gap at ${index}`);
  });
  const revisionById = new Map(raw.revisions.map((revision) => [revision.revisionId, revision]));
  const responseById = new Map(raw.responses.map((response) => [response.id, response]));
  const placementById = new Map(raw.placements.map((placement) => [placement.id, placement]));
  for (const item of raw.items) {
    assert(revisionById.has(item.currentRevisionId), `${label}: current revision missing`);
    if (item.currentResponseId) {
      const response = responseById.get(item.currentResponseId);
      assert(response, `${label}: current response pointer dangling`);
      assert(response.revisionId === item.currentRevisionId, `${label}: current response belongs to another revision`);
    }
    if (item.currentPlacementId) {
      const placement = placementById.get(item.currentPlacementId);
      assert(placement, `${label}: current placement pointer dangling`);
      const response = responseById.get(placement.responseId);
      assert(response, `${label}: placement response missing`);
      assert(placement.revisionId === item.currentRevisionId, `${label}: placement is for another revision`);
      assert(response.revisionId === item.currentRevisionId, `${label}: placed response is for another revision`);
      assert(response.kind === "current_yes", `${label}: non-affirmative response was placed`);
      assert(item.currentResponseId === response.id, `${label}: placement does not use current response`);
    }
    const checkpoint = raw.checkpoints.find((entry) => entry.itemId === item.id);
    assert(checkpoint, `${label}: checkpoint missing for item`);
    assert(checkpoint.runId === item.activeRunId, `${label}: active run and checkpoint differ`);
    assert(checkpoint.snapshotRunId === item.activeRunId, `${label}: snapshot run ID differs`);
  }
}

async function main() {
  const healthResponse = await fetch(`${baseURL}/api/health`);
  const health = await healthResponse.json();
  assert(health.ok && health.service === "still-open", "health check failed");
  observations.revision = health.revision ?? "unknown";
  if (process.env.EXPECTED_REVISION) {
    assert(observations.revision === process.env.EXPECTED_REVISION, "deployed revision does not match EXPECTED_REVISION");
  }

  // Sequence A: deferred question, unrelated covered control, both browsers closed,
  // old reply, refused stale save, correction, fresh offer, fresh acceptance.
  const a = await startPair("main");
  try {
    const doors = await command(a.owner.request, a.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Doors",
      text: "Can you cover Friday evening?", source: "typed",
    });
    assert(doors.ok, "main: first proposal failed");
    const chairs = await command(a.owner.request, a.locator, {
      type: "propose", role: "organizer", slot: 1, label: "Chairs",
      text: "Can you set up chairs on Monday?", source: "typed",
    });
    assert(chairs.ok, "main: second proposal failed");
    const doorsItem = doors.view.items.find((item) => item.slot === 0);
    const chairsItem = chairs.view.items.find((item) => item.slot === 1);
    const deferred = await command(a.volunteer.request, a.locator, {
      type: "defer", role: "volunteer", itemId: doorsItem.id, revisionId: doorsItem.currentRevisionId,
    });
    assert(deferred.ok, "main: defer failed");
    const chairsYes = await command(a.volunteer.request, a.locator, {
      type: "reply", role: "volunteer", itemId: chairsItem.id,
      revisionId: chairsItem.currentRevisionId, kind: "current_yes",
    });
    assert(chairsYes.ok, "main: control reply failed");
    const chairsSaved = await command(a.owner.request, a.locator, {
      type: "save", role: "organizer", itemId: chairsItem.id,
      revisionId: chairsItem.currentRevisionId,
      responseId: chairsYes.view.items.find((item) => item.slot === 1).currentResponse.id,
    });
    assert(chairsSaved.ok, "main: control save failed");

    const afterReopen = await reopen(a);
    assert(afterReopen.ownerView.otherPresent, "main: volunteer seat missing after reopen");
    const oldRevisionId = doorsItem.currentRevisionId;
    const edit = await command(a.owner.request, a.locator, {
      type: "edit", role: "organizer", itemId: doorsItem.id, revisionId: oldRevisionId,
      label: "Doors", text: "Can you cover Saturday evening?", source: "typed",
    });
    assert(edit.ok, "main: edit failed");
    const editedDoors = edit.view.items.find((item) => item.slot === 0);
    assert(editedDoors.currentRevisionNumber === 2 && editedDoors.status === "open", "main: edited row should be open at request 2");
    assert(editedDoors.history[0].responses.length === 0, "main: old answer was inherited into new request");
    const afterEditView = await view(a.volunteer.request, a.locator);
    assert(afterEditView.ok && afterEditView.view.items.find((item) => item.slot === 0).currentRevisionId === editedDoors.currentRevisionId, "main: volunteer did not see changed wording");

    const oldReply = await command(a.volunteer.request, a.locator, {
      type: "reply", role: "volunteer", itemId: doorsItem.id, revisionId: oldRevisionId, kind: "historical_yes",
    });
    assert(oldReply.ok, "main: historical reply failed");
    const oldReplyItem = oldReply.view.items.find((item) => item.slot === 0);
    assert(oldReplyItem.status === "open" && oldReplyItem.pendingStep === "review-change", "main: historical reply did not require fresh review");
    const historicalResponse = oldReplyItem.history.find((revision) => revision.revisionId === oldRevisionId).responses[0];
    assert(historicalResponse && historicalResponse.kind === "historical_yes", "main: historical reply not recorded under earlier wording");
    const badSave = await command(a.owner.request, a.locator, {
      type: "save", role: "organizer", itemId: doorsItem.id,
      revisionId: editedDoors.currentRevisionId, responseId: historicalResponse.id,
    });
    assert(!badSave.ok, "main: stale save was accepted");
    const rawAfterBadSave = inspect(a.locator);
    checkRaw(rawAfterBadSave, "main-after-bad-save");
    const rawDoors = rawAfterBadSave.items.find((item) => item.id === doorsItem.id);
    assert(!rawDoors.currentPlacementId && !rawDoors.currentResponseId, "main: stale attempt changed authoritative coverage");

    const review = await command(a.volunteer.request, a.locator, {
      type: "review", role: "volunteer", itemId: doorsItem.id, revisionId: editedDoors.currentRevisionId,
      choice: "decline", message: "Saturday does not work. Could we do Sunday?",
    });
    assert(review.ok, "main: review decline failed");
    const secondEdit = await command(a.owner.request, a.locator, {
      type: "edit", role: "organizer", itemId: doorsItem.id, revisionId: editedDoors.currentRevisionId,
      label: "Doors", text: "Can you cover Friday evening?", source: "typed",
    });
    assert(secondEdit.ok, "main: restoring earlier wording failed");
    const restored = secondEdit.view.items.find((item) => item.slot === 0);
    assert(restored.currentRevisionNumber === 3 && restored.currentRevisionId !== oldRevisionId, "main: restored wording reused the old revision identity");
    assert(restored.status === "open" && !restored.currentResponse, "main: restoring old words inherited an old answer");
    const freshYes = await command(a.volunteer.request, a.locator, {
      type: "reply", role: "volunteer", itemId: doorsItem.id, revisionId: restored.currentRevisionId, kind: "current_yes",
    });
    assert(freshYes.ok, "main: fresh yes failed");
    const freshItem = freshYes.view.items.find((item) => item.slot === 0);
    const save = await command(a.owner.request, a.locator, {
      type: "save", role: "organizer", itemId: doorsItem.id, revisionId: restored.currentRevisionId,
      responseId: freshItem.currentResponse.id,
    });
    assert(save.ok, "main: final save failed");
    const raw = inspect(a.locator);
    checkRaw(raw, "main-final");
    const finalDoors = raw.items.find((item) => item.id === doorsItem.id);
    const finalChairs = raw.items.find((item) => item.id === chairsItem.id);
    const finalPlacement = raw.placements.find((placement) => placement.id === finalDoors.currentPlacementId);
    const finalResponse = raw.responses.find((response) => response.id === finalDoors.currentResponseId);
    const controlPlacement = raw.placements.find((placement) => placement.id === finalChairs.currentPlacementId);
    assert(finalDoors.currentRevisionId === restored.currentRevisionId, "main: final current revision mismatch");
    assert(finalResponse?.kind === "current_yes" && finalResponse.revisionId === restored.currentRevisionId, "main: final response mismatch");
    assert(finalPlacement?.revisionId === restored.currentRevisionId && finalPlacement.responseId === finalResponse.id, "main: final placement mismatch");
    assert(finalPlacement.revisionNumber === 3, "main: final placement did not reference request 3");
    assert(controlPlacement?.revisionNumber === 1 && finalChairs.currentPlacementId === controlPlacement.id, "main: unchanged control was altered");
    const historical = raw.responses.filter((response) => response.kind === "historical_yes");
    assert(historical.length === 1 && historical[0].revisionId === oldRevisionId, "main: historical reply not preserved on request 1");
    assert(raw.events.filter((event) => event.type === "placement").length === 2, "main: expected exactly two committed placements");
    observations.sequences.main = {
      controls: { unchangedCovered: true, finalRequest: finalPlacement.revisionNumber, placementCount: raw.events.filter((event) => event.type === "placement").length },
      oldRevisionIdPreserved: historical[0].revisionId === oldRevisionId && oldRevisionId !== restored.currentRevisionId,
      staleSaveRefused: { code: badSave.error?.code ?? "unknown" },
      correctionDeclinedAndReoffered: true,
      freshAcceptanceOnly: finalResponse.revisionId === restored.currentRevisionId,
      history: raw.revisions.filter((revision) => revision.itemId === doorsItem.id).map((revision) => ({ number: revision.revisionNumber, text: revision.text })),
      responses: raw.responses.filter((response) => response.itemId === doorsItem.id).map((response) => ({ kind: response.kind, revisionNumber: response.revisionNumber, message: response.message })),
      events: raw.events.map((event) => ({ ordinal: event.ordinal, type: event.type, revisionNumber: event.revisionNumber })),
    };
  } finally {
    await a.owner.close().catch(() => undefined);
    await a.volunteer.close().catch(() => undefined);
  }

  // Sequence B: wait blocks edits; released wait allows an edit.
  const b = await startPair("wait");
  try {
    const proposed = await command(b.owner.request, b.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Door", text: "Can you cover Tuesday?", source: "typed",
    });
    assert(proposed.ok, "wait: proposal failed");
    const item = proposed.view.items[0];
    const wait = await command(b.volunteer.request, b.locator, {
      type: "wait", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId,
    });
    assert(wait.ok, "wait: volunteer could not ask to wait");
    const blockedEdit = await command(b.owner.request, b.locator, {
      type: "edit", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId,
      label: "Door", text: "Can you cover Wednesday?", source: "typed",
    });
    assert(!blockedEdit.ok && blockedEdit.error?.code === "wait-blocked", "wait: organizer edit was not blocked");
    const blockedPropose = await command(b.owner.request, b.locator, {
      type: "propose", role: "organizer", slot: 1, label: "Second", text: "Can you cover Thursday?", source: "typed",
    });
    assert(!blockedPropose.ok && blockedPropose.error?.code === "wait-blocked", "wait: second proposal was not blocked");
    const released = await command(b.volunteer.request, b.locator, {
      type: "releaseWait", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId,
    });
    assert(released.ok, "wait: release failed");
    const allowedEdit = await command(b.owner.request, b.locator, {
      type: "edit", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId,
      label: "Door", text: "Can you cover Wednesday?", source: "typed",
    });
    assert(allowedEdit.ok, "wait: edit after release failed");
    const raw = inspect(b.locator);
    checkRaw(raw, "wait-final");
    assert(raw.room.wait === null && raw.items[0].currentRevisionId !== item.currentRevisionId, "wait: released wait did not allow new revision");
    observations.sequences.wait = { editBlocked: true, secondProposalBlocked: true, releasedThenEdited: true };
  } finally {
    await b.owner.close().catch(() => undefined);
    await b.volunteer.close().catch(() => undefined);
  }

  // Sequence C: lost response retry deduplicates; edit after placement clears coverage.
  const c = await startPair("placed");
  try {
    const proposed = await command(c.owner.request, c.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Desk", text: "Can you cover Friday morning?", source: "typed",
    });
    assert(proposed.ok, "placed: proposal failed");
    const item = proposed.view.items[0];
    const replyId = randomUUID();
    const replyBody = {
      type: "reply", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId, kind: "current_yes",
    };
    const firstReply = await command(c.volunteer.request, c.locator, replyBody, replyId);
    assert(firstReply.ok, "placed: initial reply failed");
    const retriedReply = await command(c.volunteer.request, c.locator, replyBody, replyId);
    assert(retriedReply.ok && retriedReply.deduped === true, "placed: lost-response retry was not deduplicated");
    const response = firstReply.view.items[0].currentResponse;
    const saved = await command(c.owner.request, c.locator, {
      type: "save", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId, responseId: response.id,
    });
    assert(saved.ok, "placed: save failed");
    const edited = await command(c.owner.request, c.locator, {
      type: "edit", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId,
      label: "Desk", text: "Can you cover Saturday morning?", source: "typed",
    });
    assert(edited.ok, "placed: edit after placement failed");
    const raw = inspect(c.locator);
    checkRaw(raw, "placed-final");
    const rawItem = raw.items[0];
    const placements = raw.placements.filter((placement) => placement.itemId === item.id);
    assert(raw.responses.filter((entry) => entry.itemId === item.id && entry.revisionId === item.currentRevisionId).length === 1, "placed: duplicate reply committed");
    assert(placements.length === 1 && placements[0].revisionId === item.currentRevisionId, "placed: earlier placement history was not preserved");
    assert(rawItem.currentRevisionId !== item.currentRevisionId && !rawItem.currentResponseId && !rawItem.currentPlacementId, "placed: edit did not clear old coverage");
    observations.sequences.placed = { duplicateReplyDeduplicated: true, placementHistoryPreserved: true, editClearedCoverage: true };
  } finally {
    await c.owner.close().catch(() => undefined);
    await c.volunteer.close().catch(() => undefined);
  }

  // Sequence D: an overlapping save and edit. Exactly one commits; the final
  // authoritative roster cannot show coverage on the new wording.
  const d = await startPair("race");
  try {
    const proposed = await command(d.owner.request, d.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Kitchen", text: "Can you cover Friday lunch?", source: "typed",
    });
    assert(proposed.ok, "race: proposal failed");
    const item = proposed.view.items[0];
    const yes = await command(d.volunteer.request, d.locator, {
      type: "reply", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId, kind: "current_yes",
    });
    assert(yes.ok, "race: reply failed");
    const responseId = yes.view.items[0].currentResponse.id;
    const cookies = (await d.owner.cookies()).map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
    const raceHeaders = { ...headers, Cookie: cookies };
    const send = async (body) => {
      const response = await fetch(`${origin}/api/commands`, {
        method: "POST",
        headers: raceHeaders,
        body: JSON.stringify({ locator: d.locator, requestId: randomUUID(), ...body }),
      });
      return await response.json();
    };
    const [saveResult, editResult] = await Promise.all([
      send({ type: "save", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId, responseId }),
      send({ type: "edit", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId, label: "Kitchen", text: "Can you cover Saturday lunch?", source: "typed" }),
    ]);
    assert(editResult.ok, "race: edit did not commit");
    const raw = inspect(d.locator);
    checkRaw(raw, "race-final");
    const rawItem = raw.items[0];
    const rev2 = raw.revisions.find((revision) => revision.itemId === item.id && revision.revisionNumber === 2);
    assert(rev2 && rawItem.currentRevisionId === rev2.revisionId, "race: new revision missing");
    assert(!rawItem.currentResponseId && !rawItem.currentPlacementId, "race: old coverage survived new revision");
    assert(!raw.placements.some((placement) => placement.revisionId === rev2.revisionId), "race: placement referenced new revision");
    const itemEvents = raw.events.filter((event) => event.itemId === item.id);
    const lastEditIndex = itemEvents.map((event) => event.type).lastIndexOf("edited");
    const placementAfterEdit = itemEvents.slice(lastEditIndex + 1).some((event) => event.type === "placement");
    assert(!placementAfterEdit, "race: placement committed after edit");
    observations.sequences.race = {
      saveCommitted: saveResult.ok === true,
      saveError: saveResult.ok === true ? null : saveResult.error?.code ?? "unknown",
      editCommitted: editResult.ok === true,
      finalCoverageCleared: true,
      placementAfterEdit: false,
      events: itemEvents.map((event) => ({ ordinal: event.ordinal, type: event.type, revisionNumber: event.revisionNumber })),
    };
  } finally {
    await d.owner.close().catch(() => undefined);
    await d.volunteer.close().catch(() => undefined);
  }

  // Sequence E: a current yes resolves the matching hold atomically, without a separate release.
  const e = await startPair("wait-resolve");
  try {
    const proposed = await command(e.owner.request, e.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Desk", text: "Can you cover Tuesday morning?", source: "typed",
    });
    assert(proposed.ok, "wait-resolve: proposal failed");
    const item = proposed.view.items[0];
    const waited = await command(e.volunteer.request, e.locator, {
      type: "wait", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId,
    });
    assert(waited.ok, "wait-resolve: wait failed");
    const yes = await command(e.volunteer.request, e.locator, {
      type: "reply", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId, kind: "current_yes",
    });
    assert(yes.ok, "wait-resolve: yes failed");
    assert(!yes.view.wait, "wait-resolve: matching hold was not released by current yes");
    const responseId = yes.view.items[0].currentResponse.id;
    const saved = await command(e.owner.request, e.locator, {
      type: "save", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId, responseId,
    });
    assert(saved.ok, "wait-resolve: save after wait->yes failed");
    const raw = inspect(e.locator);
    checkRaw(raw, "wait-resolve-final");
    assert(raw.room.wait === null, "wait-resolve: raw hold remained");
    assert(raw.items[0].currentPlacementId && raw.items[0].currentResponseId, "wait-resolve: final coverage missing");
    observations.sequences.waitResolve = { currentYesReleasedMatchingHold: true, saveCommitted: true };
  } finally {
    await e.owner.close().catch(() => undefined);
    await e.volunteer.close().catch(() => undefined);
  }

  // Sequence F: a correction is recorded verbatim, leaves the row open and cannot be saved as a yes.
  const f = await startPair("correction");
  try {
    const proposed = await command(f.owner.request, f.locator, {
      type: "propose", role: "organizer", slot: 0, label: "Desk", text: "Can you cover Friday morning?", source: "typed",
    });
    assert(proposed.ok, "correction: proposal failed");
    const item = proposed.view.items[0];
    const correction = await command(f.volunteer.request, f.locator, {
      type: "reply", role: "volunteer", itemId: item.id, revisionId: item.currentRevisionId,
      kind: "correction", message: "Only if I can leave at 2:30.",
    });
    assert(correction.ok, "correction: correction reply failed");
    assert(correction.view.items[0].status === "open" && !correction.view.items[0].currentResponse, "correction: row was not left open");
    const raw = inspect(f.locator);
    checkRaw(raw, "correction-final");
    const rawItem = raw.items[0];
    assert(!rawItem.currentResponseId && !rawItem.currentPlacementId, "correction: coverage was silently created");
    assert(raw.responses.some((response) => response.kind === "correction" && response.message === "Only if I can leave at 2:30."), "correction: message was not stored verbatim");
    const badSave = await command(f.owner.request, f.locator, {
      type: "save", role: "organizer", itemId: item.id, revisionId: item.currentRevisionId,
      responseId: raw.responses[0].id,
    });
    assert(!badSave.ok, "correction: save succeeded without a current yes");
    observations.sequences.correction = { rowLeftOpen: true, messagePreserved: true, saveRefused: true };
  } finally {
    await f.owner.close().catch(() => undefined);
    await f.volunteer.close().catch(() => undefined);
  }

  observations.checks = {
    mainChangeAndCorrection: true,
    unchangedControlPreserved: true,
    historicalAnswerStayedOnOriginalRequest: true,
    staleSaveRefused: true,
    restoringWordsDidNotRestoreApproval: true,
    waitBlockedChangesUntilReleased: true,
    lostResponseRetryDeduplicated: true,
    editAfterPlacementClearedCoverage: true,
    overlappingSaveAndEditLeftNewRevisionUncovered: true,
    waitResolvedByCurrentYes: true,
    correctionLeftOpenAndUnsaveable: true,
    rawReferencesAndEventOrderVerified: true,
  };
  passed = Object.values(observations.checks).every(Boolean);
}

try {
  await main();
} catch (error) {
  observations.error = error instanceof Error ? error.message : String(error);
  observations.passed = false;
} finally {
  for (const dir of profileDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of temporary browser profiles.
    }
  }
}

observations.finishedAt = new Date().toISOString();
observations.passed = passed;
mkdirSync(runDir, { recursive: true });
writeFileSync(join(runDir, "O1.json"), JSON.stringify(observations, null, 2) + "\n");
const lines = [
  "# O1 · Independent roster verification",
  "",
  `- Started: ${observations.startedAt}`,
  `- Finished: ${observations.finishedAt}`,
  `- Target: ${target} (${baseURL})`,
  `- Observed health revision: ${observations.revision ?? "unknown"}`,
  `- Result: ${passed ? "PASS" : "FAIL / UNKNOWN"}`,
  "",
  "## Conditions",
  "",
  ...Object.entries(observations.checks).map(([name, value]) => `- ${value ? "PASS" : "NOT MET"} — ${name}`),
  "",
  "## Observed sequences",
  "",
  "```json",
  JSON.stringify(observations.sequences, null, 2),
  "```",
  "",
  "## Misses or error",
  "",
  observations.error ? `- ${observations.error}` : "- None in the attempted synthetic sequences.",
  "",
  "Raw records were read through the read-only internal `inspect:room` query. Room locators, cookies, invitation tokens, raw snapshots and drafts are excluded from this record. No human participant is represented by this technical check.",
  "",
];
writeFileSync(join(runDir, "O1.md"), lines.join("\n"));
console.log(JSON.stringify({ passed, checks: observations.checks, error: observations.error ?? null, runDir }, null, 2));
if (!passed) process.exitCode = 1;
