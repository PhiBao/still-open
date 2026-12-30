import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Server-only persistence for a suspended Mastra workflow run.
 * The snapshot is validated and bounded in the Node action before commit.
 */
export default defineSchema({
  workflowCheckpoints: defineTable({
    itemKey: v.string(),
    runId: v.string(),
    workflowId: v.string(),
    status: v.union(
      v.literal("suspended"),
      v.literal("success"),
      v.literal("failed"),
      v.literal("canceled"),
    ),
    step: v.union(v.literal("await-reply"), v.literal("review-change"), v.null()),
    snapshot: v.any(),
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_item", ["itemKey"])
    .index("by_run", ["runId"]),
});
