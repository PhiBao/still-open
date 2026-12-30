"use node";

import { InMemoryStore } from "@mastra/core/storage";
import type { GenericActionCtx } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import {
  DECISION_WORKFLOW_ID,
  REPLY_STEP,
  REVIEW_STEP,
  assertSafeSnapshot,
  createDecisionEngine,
  readSnapshot,
  restoreStore,
} from "./lib/turn";

type Checkpoint = {
  runId: string;
  workflowId: string;
  status: "suspended" | "success" | "failed" | "canceled";
  step: "await-reply" | "review-change" | null;
  snapshot: unknown;
  version: number;
};

function pendingStep(snapshot: Record<string, unknown>): "await-reply" | "review-change" | null {
  if (snapshot.status !== "suspended") return null;
  const paths = snapshot.suspendedPaths;
  if (!paths || typeof paths !== "object") {
    throw new Error("WORKFLOW_MISSING_SUSPENDED_PATHS");
  }
  if (REVIEW_STEP in paths) return "review-change";
  if (REPLY_STEP in paths) return "await-reply";
  throw new Error("WORKFLOW_UNKNOWN_SUSPENDED_STEP");
}

function checkpointMeta(snapshot: Record<string, unknown>) {
  return {
    status: snapshot.status as "suspended" | "success" | "failed" | "canceled",
    step: pendingStep(snapshot),
    snapshotBytes: Buffer.byteLength(JSON.stringify(snapshot), "utf8"),
  };
}

async function saveCheckpoint(
  ctx: GenericActionCtx<DataModel>,
  itemKey: string,
  runId: string,
  snapshot: Record<string, unknown>,
  expectedVersion: number,
): Promise<{ id: string; version: number }> {
  const meta = checkpointMeta(snapshot);
  return await ctx.runMutation(internal.checkpoints.save, {
    itemKey,
    runId,
    workflowId: DECISION_WORKFLOW_ID,
    status: meta.status,
    step: meta.step,
    snapshot,
    expectedVersion,
    now: Date.now(),
  });
}

function conflictReason(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("CHECKPOINT_CONFLICT")) return "conflict";
  return null;
}

export const proofStart = internalAction({
  args: {
    itemKey: v.string(),
    runId: v.string(),
    revisionId: v.string(),
    earlierRevisionIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const store = new InMemoryStore();
    const engine = createDecisionEngine(store);
    const run = await engine.workflow.createRun({ runId: args.runId });
    const result = await run.start({
      inputData: {
        revisionId: args.revisionId,
        earlierRevisionIds: args.earlierRevisionIds,
      },
    });
    const snapshot = await readSnapshot(store, args.runId);
    if (!snapshot) throw new Error("CHECKPOINT_MISSING_AFTER_START");
    assertSafeSnapshot(snapshot, args.runId);
    if (result.status !== "suspended") throw new Error("WORKFLOW_DID_NOT_SUSPEND");
    const saved = await saveCheckpoint(ctx, args.itemKey, args.runId, snapshot, 0);
    const meta = checkpointMeta(snapshot);
    return {
      ok: true,
      pid: process.pid,
      runId: args.runId,
      revisionId: args.revisionId,
      version: saved.version,
      ...meta,
    };
  },
});

export const proofReply = internalAction({
  args: {
    itemKey: v.string(),
    runId: v.string(),
    revisionId: v.string(),
    expectedVersion: v.number(),
    commit: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const checkpoint = (await ctx.runQuery(internal.checkpoints.load, {
      itemKey: args.itemKey,
    })) as Checkpoint | null;
    if (!checkpoint) return { ok: false, reason: "missing" };
    if (checkpoint.runId !== args.runId || checkpoint.workflowId !== DECISION_WORKFLOW_ID) {
      return { ok: false, reason: "run-mismatch" };
    }
    if (checkpoint.status !== "suspended" || checkpoint.step !== REPLY_STEP) {
      return { ok: false, reason: "wrong-step", step: checkpoint.step };
    }
    if (checkpoint.version !== args.expectedVersion) {
      return { ok: false, reason: "version-mismatch", version: checkpoint.version };
    }
    const store = await restoreStore(args.runId, checkpoint.snapshot as Record<string, unknown>);
    const engine = createDecisionEngine(store);
    const run = await engine.workflow.createRun({ runId: args.runId });
    const result = await run.resume({
      step: REPLY_STEP,
      resumeData: { kind: "historical_yes" as const, revisionId: args.revisionId },
    });
    const snapshot = await readSnapshot(store, args.runId);
    if (!snapshot) throw new Error("CHECKPOINT_MISSING_AFTER_REPLY");
    const meta = checkpointMeta(snapshot);
    if (args.commit === false) {
      return {
        ok: true,
        committed: false,
        pid: process.pid,
        resultStatus: result.status,
        ...meta,
      };
    }
    try {
      const saved = await saveCheckpoint(ctx, args.itemKey, args.runId, snapshot, args.expectedVersion);
      return {
        ok: true,
        committed: true,
        pid: process.pid,
        resultStatus: result.status,
        version: saved.version,
        ...meta,
      };
    } catch (error) {
      const reason = conflictReason(error);
      if (reason) return { ok: false, reason };
      throw error;
    }
  },
});

export const proofReview = internalAction({
  args: {
    itemKey: v.string(),
    runId: v.string(),
    revisionId: v.string(),
    expectedVersion: v.number(),
    choice: v.optional(v.union(v.literal("current_yes"), v.literal("decline"))),
  },
  handler: async (ctx, args) => {
    const checkpoint = (await ctx.runQuery(internal.checkpoints.load, {
      itemKey: args.itemKey,
    })) as Checkpoint | null;
    if (!checkpoint) return { ok: false, reason: "missing" };
    if (checkpoint.runId !== args.runId || checkpoint.workflowId !== DECISION_WORKFLOW_ID) {
      return { ok: false, reason: "run-mismatch" };
    }
    if (checkpoint.status !== "suspended" || checkpoint.step !== REVIEW_STEP) {
      return { ok: false, reason: "wrong-step", step: checkpoint.step };
    }
    if (checkpoint.version !== args.expectedVersion) {
      return { ok: false, reason: "version-mismatch", version: checkpoint.version };
    }
    const store = await restoreStore(args.runId, checkpoint.snapshot as Record<string, unknown>);
    const engine = createDecisionEngine(store);
    const run = await engine.workflow.createRun({ runId: args.runId });
    const result = await run.resume({
      step: REVIEW_STEP,
      resumeData: { choice: args.choice ?? ("current_yes" as const), revisionId: args.revisionId },
    });
    const snapshot = await readSnapshot(store, args.runId);
    if (!snapshot) throw new Error("CHECKPOINT_MISSING_AFTER_REVIEW");
    const meta = checkpointMeta(snapshot);
    try {
      const saved = await saveCheckpoint(ctx, args.itemKey, args.runId, snapshot, args.expectedVersion);
      return {
        ok: true,
        committed: true,
        pid: process.pid,
        resultStatus: result.status,
        version: saved.version,
        choice: args.choice ?? "current_yes",
        ...meta,
      };
    } catch (error) {
      const reason = conflictReason(error);
      if (reason) return { ok: false, reason };
      throw error;
    }
  },
});
