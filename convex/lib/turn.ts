"use node";

import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";

export const DECISION_WORKFLOW_ID = "still-open-decision";
export const REPLY_STEP = "await-reply";
export const REVIEW_STEP = "review-change";
export const MAX_SNAPSHOT_BYTES = 64 * 1024;

const decisionInputSchema = z.object({
  revisionId: z.string().min(1),
  earlierRevisionIds: z.array(z.string().min(1)).optional(),
});

const replyResumeSchema = z.object({
  kind: z.enum(["historical_yes", "current_yes", "decline"]),
  revisionId: z.string().min(1),
});

const reviewResumeSchema = z.object({
  choice: z.enum(["current_yes", "decline"]),
  revisionId: z.string().min(1),
});

const replyResultSchema = z.object({
  status: z.enum(["current_yes", "decline", "review_change"]),
  revisionId: z.string().min(1),
  replyRevisionId: z.string().min(1),
});

const decisionResultSchema = z.object({
  status: z.enum(["current_yes", "decline"]),
  revisionId: z.string().min(1),
});

const awaitReplyStep = createStep({
  id: REPLY_STEP,
  inputSchema: decisionInputSchema,
  resumeSchema: replyResumeSchema,
  suspendSchema: z.object({ need: z.literal("reply") }),
  outputSchema: replyResultSchema,
  execute: async ({ inputData, resumeData, suspend }) => {
    if (!resumeData) return await suspend({ need: "reply" });
    if (resumeData.kind === "historical_yes") {
      const earlier = inputData.earlierRevisionIds ?? [];
      if (resumeData.revisionId === inputData.revisionId || !earlier.includes(resumeData.revisionId)) {
        throw new Error("STALE_WORKFLOW_REVISION");
      }
      return {
        status: "review_change" as const,
        revisionId: inputData.revisionId,
        replyRevisionId: resumeData.revisionId,
      };
    }
    if (resumeData.revisionId !== inputData.revisionId) {
      throw new Error("STALE_WORKFLOW_REVISION");
    }
    return {
      status: resumeData.kind,
      revisionId: inputData.revisionId,
      replyRevisionId: resumeData.revisionId,
    };
  },
});

const reviewChangeStep = createStep({
  id: REVIEW_STEP,
  inputSchema: replyResultSchema,
  resumeSchema: reviewResumeSchema,
  suspendSchema: z.object({ need: z.literal("review-change") }),
  outputSchema: decisionResultSchema,
  execute: async ({ inputData, resumeData, suspend }) => {
    if (inputData.status !== "review_change") {
      return { status: inputData.status, revisionId: inputData.revisionId };
    }
    if (!resumeData) return await suspend({ need: "review-change" });
    if (resumeData.revisionId !== inputData.revisionId) {
      throw new Error("REVIEW_NEEDS_CURRENT_REVISION");
    }
    return { status: resumeData.choice, revisionId: resumeData.revisionId };
  },
});

export type DecisionWorkflow = ReturnType<typeof buildDecisionWorkflow>;
export type WorkflowStore = InMemoryStore;

export function buildDecisionWorkflow() {
  return createWorkflow({
    id: DECISION_WORKFLOW_ID,
    inputSchema: decisionInputSchema,
    outputSchema: decisionResultSchema,
    options: { storageVersion: 1 },
  })
    .then(awaitReplyStep)
    .then(reviewChangeStep)
    .commit();
}

export function createDecisionEngine(store: InMemoryStore) {
  const workflow = buildDecisionWorkflow();
  const mastra = new Mastra({
    workflows: { decision: workflow },
    storage: store,
    logger: false,
  });
  return { mastra, workflow: mastra.getWorkflow("decision") };
}

export function assertSafeSnapshot(snapshot: unknown, runId: string): asserts snapshot is Record<string, unknown> {
  if (!snapshot || typeof snapshot !== "object") {
    throw new Error("CHECKPOINT_MISSING_SNAPSHOT");
  }
  const candidate = snapshot as Record<string, unknown>;
  if (candidate.runId !== runId || typeof candidate.status !== "string") {
    throw new Error("CHECKPOINT_INVALID_SNAPSHOT");
  }
  const bytes = Buffer.byteLength(JSON.stringify(candidate), "utf8");
  if (bytes > MAX_SNAPSHOT_BYTES) {
    throw new Error("CHECKPOINT_TOO_LARGE");
  }
  const parsed = JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>;
  if (parsed.runId !== runId || parsed.status !== candidate.status) {
    throw new Error("CHECKPOINT_NOT_SERIALIZABLE");
  }
}

export async function readSnapshot(store: InMemoryStore, runId: string): Promise<Record<string, unknown> | null> {
  const workflows = await store.getStore("workflows");
  if (!workflows) throw new Error("WORKFLOW_STORE_UNAVAILABLE");
  const snapshot = await workflows.loadWorkflowSnapshot({
    workflowName: DECISION_WORKFLOW_ID,
    runId,
    storageVersion: 1,
  });
  if (!snapshot) return null;
  assertSafeSnapshot(snapshot, runId);
  return snapshot as unknown as Record<string, unknown>;
}

export async function restoreStore(runId: string, snapshot: Record<string, unknown>): Promise<InMemoryStore> {
  assertSafeSnapshot(snapshot, runId);
  const store = new InMemoryStore();
  const workflows = await store.getStore("workflows");
  if (!workflows) throw new Error("WORKFLOW_STORE_UNAVAILABLE");
  const copy = JSON.parse(JSON.stringify(snapshot)) as Parameters<typeof workflows.persistWorkflowSnapshot>[0]["snapshot"];
  const result = await workflows.persistWorkflowSnapshot({
    workflowName: DECISION_WORKFLOW_ID,
    runId,
    snapshot: copy,
    expectedStatus: copy.status,
  });
  if (result === false) throw new Error("WORKFLOW_RESTORE_REJECTED");
  return store;
}
