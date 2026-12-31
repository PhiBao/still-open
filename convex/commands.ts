"use node";

import { randomUUID } from "node:crypto";
import { InMemoryStore } from "@mastra/core/storage";
import { v } from "convex/values";
import type { RoomView } from "../shared/types";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import {
  REPLY_STEP,
  REVIEW_STEP,
  assertSafeSnapshot,
  createDecisionEngine,
  readSnapshot,
  restoreStore,
} from "./lib/turn";

const roleValidator = v.union(v.literal("organizer"), v.literal("volunteer"));
const sourceValidator = v.union(
  v.literal("typed"),
  v.literal("speech"),
  v.literal("edited_speech"),
  v.literal("practice"),
);
const responseKindValidator = v.union(
  v.literal("historical_yes"),
  v.literal("current_yes"),
  v.literal("decline"),
  v.literal("correction"),
);

const MAX_LABEL = 48;
const MAX_QUESTION = 240;
const MAX_MESSAGE = 320;

type Role = "organizer" | "volunteer";
type ContextItem = {
  id: string;
  slot: number;
  label: string;
  currentRevisionId: string;
  nextRevisionNumber: number;
  decisionKey: string;
  activeRunId: string | null;
  runStatus: "suspended" | "success" | "failed" | "none";
  pendingStep: "await-reply" | "review-change" | null;
  deferred: { revisionId: string; since: number } | null;
};
type CommandContext = {
  ok: true;
  actor: {
    sessionId: string;
    roomId: string;
    locator: string;
    mode: "shared" | "practice";
    role: Role;
    wait: { itemId: string; revisionId: string; setByRole: Role; since: number } | null;
    expiresAt: number;
  };
  item: ContextItem | null;
  items: Array<{
    id: string;
    slot: number;
    currentRevisionId: string;
    pendingStep: "await-reply" | "review-change" | null;
    runStatus: string;
  }>;
  revisions: Array<{ revisionId: string; revisionNumber: number; itemId: string }>;
  checkpoint: {
    version: number;
    runId: string;
    status: "suspended" | "success" | "failed" | "canceled";
    step: "await-reply" | "review-change" | null;
  } | null;
  operation: { roomId: string; fingerprint: string; resultCode: string } | null;
};

type ErrorResult = { ok: false; error: { code: string; message: string; field?: string } };
type CommandResult = { ok: true; view: RoomView; deduped?: boolean } | ErrorResult;
type MutationResult = { ok: true; deduped?: boolean } | ErrorResult;
type QueryViewResult = { ok: true; view: RoomView } | ErrorResult;

function fail(code: string, message: string, field?: string): ErrorResult {
  return { ok: false, error: field ? { code, message, field } : { code, message } };
}

function fingerprint(args: {
  locator: string;
  type: string;
  role?: Role;
  itemId?: string;
  revisionId?: string;
  responseId?: string;
  label?: string;
  text?: string;
  source?: string;
  kind?: string;
  choice?: string;
  message?: string;
  slot?: number;
}) {
  return JSON.stringify({
    locator: args.locator,
    type: args.type,
    role: args.role ?? null,
    itemId: args.itemId ?? null,
    revisionId: args.revisionId ?? null,
    responseId: args.responseId ?? null,
    label: args.label ?? null,
    text: args.text ?? null,
    source: args.source ?? null,
    kind: args.kind ?? null,
    choice: args.choice ?? null,
    message: args.message ?? null,
    slot: args.slot ?? null,
  });
}

function validateLabel(label?: string): ErrorResult | null {
  if (!label || !label.trim() || label.trim().length > MAX_LABEL) {
    return fail("invalid-label", `Use a short shift name, up to ${MAX_LABEL} characters.`, "label");
  }
  return null;
}

function validateText(text?: string): ErrorResult | null {
  if (!text || !text.trim() || text.trim().length > MAX_QUESTION) {
    return fail("invalid-question", `Use a question up to ${MAX_QUESTION} characters.`, "text");
  }
  return null;
}

function validateMessage(message?: string): ErrorResult | null {
  if (message !== undefined && message.trim().length > MAX_MESSAGE) {
    return fail("invalid-message", `Keep your note up to ${MAX_MESSAGE} characters.`, "message");
  }
  return null;
}

function sourceFor(mode: "shared" | "practice", source?: string) {
  if (mode === "practice") return "practice" as const;
  return source === "speech" || source === "edited_speech" ? source : ("typed" as const);
}

function stepFromSnapshot(snapshot: Record<string, unknown>): "await-reply" | "review-change" | null {
  if (snapshot.status !== "suspended") return null;
  const paths = snapshot.suspendedPaths;
  if (!paths || typeof paths !== "object") throw new Error("WORKFLOW_MISSING_SUSPENDED_PATHS");
  if (REVIEW_STEP in paths) return "review-change";
  if (REPLY_STEP in paths) return "await-reply";
  throw new Error("WORKFLOW_UNKNOWN_SUSPENDED_STEP");
}

async function startWorkflow(
  runId: string,
  revisionId: string,
  earlierRevisionIds: string[],
): Promise<Record<string, unknown>> {
  const store = new InMemoryStore();
  const engine = createDecisionEngine(store);
  const run = await engine.workflow.createRun({ runId });
  const result = await run.start({
    inputData: {
      revisionId,
      ...(earlierRevisionIds.length ? { earlierRevisionIds } : {}),
    },
  });
  const snapshot = await readSnapshot(store, runId);
  if (!snapshot) throw new Error("CHECKPOINT_MISSING_AFTER_START");
  assertSafeSnapshot(snapshot, runId);
  if (result.status !== "suspended") throw new Error("WORKFLOW_DID_NOT_SUSPEND");
  return snapshot;
}

async function resumeWorkflow(
  runId: string,
  snapshot: Record<string, unknown>,
  step: "await-reply" | "review-change",
  resumeData:
    | { kind: "historical_yes" | "current_yes" | "decline"; revisionId: string }
    | { choice: "current_yes" | "decline"; revisionId: string },
): Promise<{ result: { status: string }; snapshot: Record<string, unknown> }> {
  const store = await restoreStore(runId, snapshot);
  const engine = createDecisionEngine(store);
  const run = await engine.workflow.createRun({ runId });
  const result = await run.resume({ step, resumeData });
  const nextSnapshot = await readSnapshot(store, runId);
  if (!nextSnapshot) throw new Error("CHECKPOINT_MISSING_AFTER_RESUME");
  assertSafeSnapshot(nextSnapshot, runId);
  return { result, snapshot: nextSnapshot };
}

export const execute = internalAction({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    type: v.union(
      v.literal("propose"),
      v.literal("edit"),
      v.literal("wait"),
      v.literal("releaseWait"),
      v.literal("defer"),
      v.literal("reply"),
      v.literal("review"),
      v.literal("save"),
      v.literal("withdraw"),
    ),
    requestId: v.string(),
    role: v.optional(roleValidator),
    itemId: v.optional(v.string()),
    revisionId: v.optional(v.string()),
    responseId: v.optional(v.string()),
    label: v.optional(v.string()),
    text: v.optional(v.string()),
    source: v.optional(sourceValidator),
    kind: v.optional(responseKindValidator),
    choice: v.optional(v.union(v.literal("current_yes"), v.literal("decline"))),
    message: v.optional(v.string()),
    slot: v.optional(v.number()),
    now: v.number(),
  },
  handler: async (ctx, args): Promise<CommandResult> => {
    if (!args.requestId || args.requestId.length > 120) return fail("invalid-request", "Missing request identifier.");
    const fp = fingerprint(args);
    const context = (await ctx.runQuery(internal.decisions.commandContext, {
      sessionDigest: args.sessionDigest,
      locator: args.locator,
      now: args.now,
      role: args.role,
      itemId: args.itemId,
      requestId: args.requestId,
    })) as CommandContext | ErrorResult;
    if (!context.ok) return context;
    if (context.operation) {
      if (context.operation.roomId !== context.actor.roomId || context.operation.fingerprint !== fp) {
        return fail("request-reused", "That request identifier was already used for something else.");
      }
      const fresh = (await ctx.runQuery(internal.decisions.view, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        now: args.now,
      })) as QueryViewResult;
      if (!fresh.ok) return fresh;
      return { ok: true, deduped: true, view: fresh.view };
    }

    const finish = async (extra?: { deduped?: boolean }): Promise<CommandResult> => {
      const fresh = (await ctx.runQuery(internal.decisions.view, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        now: args.now,
      })) as QueryViewResult;
      if (!fresh.ok) return fresh;
      return { ok: true, ...(extra ?? {}), view: fresh.view };
    };

    if (["wait", "releaseWait", "defer", "save", "withdraw"].includes(args.type)) {
      const result = (await ctx.runMutation(internal.decisions.applySimpleCommand, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        type: args.type as "wait" | "releaseWait" | "defer" | "save" | "withdraw",
        requestId: args.requestId,
        fingerprint: fp,
        role: args.role,
        itemId: args.itemId,
        revisionId: args.revisionId,
        responseId: args.responseId,
        now: args.now,
      })) as MutationResult;
      if (!result.ok) return result;
      return await finish(result.deduped ? { deduped: true } : undefined);
    }

    if (args.type === "propose" || args.type === "edit") {
      if (context.actor.role !== "organizer") return fail("forbidden", "Only the organizer can change a question.");
      if (context.actor.wait) {
        return fail("wait-blocked", "The volunteer asked the room to wait. Continue when they release it.");
      }
      const labelError = validateLabel(args.label);
      if (labelError) return labelError;
      const textError = validateText(args.text);
      if (textError) return textError;
      const label = args.label!.trim();
      const text = args.text!.trim();
      const source = sourceFor(context.actor.mode, args.source);

      if (args.type === "propose") {
        if (args.slot !== 0 && args.slot !== 1) return fail("invalid-slot", "Choose one of the two shift rows.");
        if (context.items.length >= 2) return fail("room-full", "This exercise already has two shifts.");
        if (context.items.some((item) => item.slot === args.slot)) {
          return fail("slot-used", "That shift row already has a question.");
        }
        const revisionId = `rev_${randomUUID()}`;
        const runId = `run_${randomUUID()}`;
        const decisionKey = `dec_${randomUUID()}`;
        const snapshot = await startWorkflow(runId, revisionId, []);
        const step = stepFromSnapshot(snapshot);
        const result = (await ctx.runMutation(internal.decisions.commitPropose, {
          sessionDigest: args.sessionDigest,
          locator: args.locator,
          role: args.role,
          type: "propose",
          requestId: args.requestId,
          fingerprint: fp,
          slot: args.slot,
          label,
          text,
          source,
          revisionId,
          revisionNumber: 1,
          runId,
          decisionKey,
          checkpointSnapshot: snapshot,
          checkpointStatus: "suspended",
          checkpointStep: step,
          now: args.now,
        })) as MutationResult;
        if (!result.ok) return result;
        return await finish(result.deduped ? { deduped: true } : undefined);
      }

      const item = context.item;
      if (!item) return fail("item-not-found", "That shift is not in this roster.");
      if (!args.revisionId || item.currentRevisionId !== args.revisionId) {
        return fail("stale-revision", "That question changed while you were editing. Check the latest wording.");
      }
      if (item.nextRevisionNumber > 8) return fail("revision-limit", "This shift has reached its limit of eight versions.");
      if (!context.checkpoint) return fail("workflow-missing", "The decision workflow is unavailable for this shift.");
      const earlier = context.revisions
        .filter((revision) => revision.itemId === item.id)
        .sort((a, b) => a.revisionNumber - b.revisionNumber)
        .map((revision) => revision.revisionId);
      const revisionId = `rev_${randomUUID()}`;
      const runId = `run_${randomUUID()}`;
      const snapshot = await startWorkflow(runId, revisionId, earlier);
      const step = stepFromSnapshot(snapshot);
      const result = (await ctx.runMutation(internal.decisions.commitPropose, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        role: args.role,
        type: "edit",
        requestId: args.requestId,
        fingerprint: fp,
        itemId: item.id,
        expectedRevisionId: args.revisionId,
        label,
        text,
        source,
        revisionId,
        revisionNumber: item.nextRevisionNumber,
        runId,
        decisionKey: item.decisionKey,
        checkpointSnapshot: snapshot,
        checkpointStatus: "suspended",
        checkpointStep: step,
        now: args.now,
      })) as MutationResult;
      if (!result.ok) return result;
      return await finish(result.deduped ? { deduped: true } : undefined);
    }

    if (context.actor.role !== "volunteer") return fail("forbidden", "Only the volunteer can answer a question.");
    const item = context.item;
    if (!item) return fail("item-not-found", "That shift is not in this roster.");
    if (!context.checkpoint || context.checkpoint.runId !== item.activeRunId) {
      return fail("workflow-missing", "The decision workflow is unavailable for this shift.");
    }
    const messageError = validateMessage(args.message);
    if (messageError) return messageError;
    const fullCheckpoint = (await ctx.runQuery(internal.checkpoints.load, {
      itemKey: item.decisionKey,
    })) as { snapshot?: unknown } | null;
    if (!fullCheckpoint || !fullCheckpoint.snapshot) return fail("workflow-missing", "The decision workflow is unavailable.");
    const currentRevision = context.revisions.find((revision) => revision.revisionId === item.currentRevisionId);
    if (!currentRevision) return fail("revision-not-found", "The current wording is missing.");

    if (args.type === "reply") {
      if (!args.kind || !args.revisionId) return fail("invalid-reply", "Choose a reply and the question it answers.");
      const target = context.revisions.find((revision) => revision.revisionId === args.revisionId);
      if (!target || target.itemId !== item.id) return fail("revision-not-found", "That wording is not in this shift.");

      if (args.kind === "historical_yes") {
        if (target.revisionId === item.currentRevisionId) {
          return fail("not-historical", "That is the current question. Use a current answer instead.");
        }
        if (item.pendingStep !== "await-reply" || context.checkpoint.status !== "suspended" || context.checkpoint.step !== REPLY_STEP) {
          return fail("wrong-step", "This shift is waiting for a fresh review, not an earlier reply.");
        }
        const resumed = await resumeWorkflow(
          context.checkpoint.runId,
          fullCheckpoint.snapshot as Record<string, unknown>,
          REPLY_STEP,
          { kind: "historical_yes", revisionId: target.revisionId },
        );
        if (resumed.result.status !== "suspended") {
          return fail("workflow-failed", "The earlier reply could not be held for a fresh review.");
        }
        const step = stepFromSnapshot(resumed.snapshot);
        const result = (await ctx.runMutation(internal.decisions.commitReply, {
          sessionDigest: args.sessionDigest,
          locator: args.locator,
          role: args.role,
          requestId: args.requestId,
          fingerprint: fp,
          itemId: item.id,
          runId: context.checkpoint.runId,
          checkpointSnapshot: resumed.snapshot,
          checkpointStatus: "suspended",
          checkpointStep: step,
          expectedCheckpointVersion: context.checkpoint.version,
          responseKind: "historical_yes",
          responseRevisionId: target.revisionId,
          responseRevisionNumber: target.revisionNumber,
          message: args.message,
          now: args.now,
        })) as MutationResult;
        if (!result.ok) return result;
        return await finish(result.deduped ? { deduped: true } : undefined);
      }

      if (target.revisionId !== item.currentRevisionId) {
        return fail("stale-revision", "That reply is for an earlier question. Answer the current wording separately.");
      }
      if (context.checkpoint.status !== "suspended") return fail("wrong-step", "This shift is not waiting for a reply.");
      let step: "await-reply" | "review-change";
      if (context.checkpoint.step === REPLY_STEP) step = REPLY_STEP;
      else if (context.checkpoint.step === REVIEW_STEP) step = REVIEW_STEP;
      else return fail("wrong-step", "This shift is not waiting for a reply.");
      if (args.kind === "correction" && !args.message?.trim()) {
        return fail("invalid-message", "Add the correction to send, or choose a plain yes or no.", "message");
      }
      const workflowKind: "current_yes" | "decline" =
        args.kind === "current_yes" ? "current_yes" : "decline";
      const resumed =
        step === REPLY_STEP
          ? await resumeWorkflow(
              context.checkpoint.runId,
              fullCheckpoint.snapshot as Record<string, unknown>,
              REPLY_STEP,
              { kind: workflowKind, revisionId: target.revisionId },
            )
          : await resumeWorkflow(
              context.checkpoint.runId,
              fullCheckpoint.snapshot as Record<string, unknown>,
              REVIEW_STEP,
              { choice: workflowKind, revisionId: target.revisionId },
            );
      if (resumed.result.status !== "success") return fail("workflow-failed", "The reply did not complete the decision step.");
      const result = (await ctx.runMutation(internal.decisions.commitReply, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        role: args.role,
        requestId: args.requestId,
        fingerprint: fp,
        itemId: item.id,
        runId: context.checkpoint.runId,
        checkpointSnapshot: resumed.snapshot,
        checkpointStatus: "success",
        checkpointStep: null,
        expectedCheckpointVersion: context.checkpoint.version,
        responseKind: args.kind,
        responseRevisionId: target.revisionId,
        responseRevisionNumber: target.revisionNumber,
        message: args.message,
        now: args.now,
      })) as MutationResult;
      if (!result.ok) return result;
      return await finish(result.deduped ? { deduped: true } : undefined);
    }

    if (args.type === "review") {
      if (!args.choice) return fail("invalid-review", "Choose whether you can cover the current wording.");
      if (!args.revisionId || args.revisionId !== item.currentRevisionId) {
        return fail("stale-revision", "The question changed. Review the current wording before answering.");
      }
      if (
        item.pendingStep !== REVIEW_STEP ||
        context.checkpoint.status !== "suspended" ||
        context.checkpoint.step !== REVIEW_STEP
      ) {
        return fail("wrong-step", "This shift is not waiting for a fresh review.");
      }
      const resumed = await resumeWorkflow(
        context.checkpoint.runId,
        fullCheckpoint.snapshot as Record<string, unknown>,
        REVIEW_STEP,
        { choice: args.choice, revisionId: item.currentRevisionId },
      );
      if (resumed.result.status !== "success") return fail("workflow-failed", "The fresh review did not complete.");
      const result = (await ctx.runMutation(internal.decisions.commitReply, {
        sessionDigest: args.sessionDigest,
        locator: args.locator,
        role: args.role,
        requestId: args.requestId,
        fingerprint: fp,
        itemId: item.id,
        runId: context.checkpoint.runId,
        checkpointSnapshot: resumed.snapshot,
        checkpointStatus: "success",
        checkpointStep: null,
        expectedCheckpointVersion: context.checkpoint.version,
        responseKind: args.choice,
        responseRevisionId: item.currentRevisionId,
        responseRevisionNumber: currentRevision.revisionNumber,
        message: args.message,
        now: args.now,
      })) as MutationResult;
      if (!result.ok) return result;
      return await finish(result.deduped ? { deduped: true } : undefined);
    }

    return fail("unknown-command", "That action is not available.");
  },
});
