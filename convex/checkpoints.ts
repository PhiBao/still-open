import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

const statusValidator = v.union(
  v.literal("suspended"),
  v.literal("success"),
  v.literal("failed"),
  v.literal("canceled"),
);

const stepValidator = v.union(
  v.literal("await-reply"),
  v.literal("review-change"),
  v.null(),
);

/**
 * Conditional compare-and-set. A second action that read the same version
 * cannot commit a second checkpoint after the first has committed.
 */
export const save = internalMutation({
  args: {
    itemKey: v.string(),
    runId: v.string(),
    workflowId: v.string(),
    status: statusValidator,
    step: stepValidator,
    snapshot: v.any(),
    expectedVersion: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    if (
      !Number.isSafeInteger(args.expectedVersion) ||
      args.expectedVersion < 0 ||
      !Number.isFinite(args.now)
    ) {
      throw new Error("CHECKPOINT_INVALID_ARGUMENT");
    }
    const existing = await ctx.db
      .query("workflowCheckpoints")
      .withIndex("by_item", (q) => q.eq("itemKey", args.itemKey))
      .unique();

    if (args.expectedVersion === 0) {
      if (existing) throw new Error("CHECKPOINT_CONFLICT");
      const id = await ctx.db.insert("workflowCheckpoints", {
        itemKey: args.itemKey,
        runId: args.runId,
        workflowId: args.workflowId,
        status: args.status,
        step: args.step,
        snapshot: args.snapshot,
        version: 1,
        createdAt: args.now,
        updatedAt: args.now,
      });
      return { id, version: 1 };
    }

    if (
      !existing ||
      existing.version !== args.expectedVersion ||
      existing.runId !== args.runId ||
      existing.workflowId !== args.workflowId
    ) {
      throw new Error("CHECKPOINT_CONFLICT");
    }
    await ctx.db.patch("workflowCheckpoints", existing._id, {
      status: args.status,
      step: args.step,
      snapshot: args.snapshot,
      version: existing.version + 1,
      updatedAt: args.now,
    });
    return { id: existing._id, version: existing.version + 1 };
  },
});

/** Internal read for actions and the independent read-only verifier. */
export const load = internalQuery({
  args: { itemKey: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("workflowCheckpoints")
      .withIndex("by_item", (q) => q.eq("itemKey", args.itemKey))
      .unique();
  },
});
