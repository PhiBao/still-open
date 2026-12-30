import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

/**
 * Read-only, internal projection used by the independent roster verifier.
 * It does not call app guard helpers and never returns credentials, snapshots or drafts.
 */
export const room = internalQuery({
  args: { locator: v.string() },
  handler: async (ctx, args) => {
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_locator", (q) => q.eq("locator", args.locator))
      .unique();
    if (!room) return null;
    const items = await ctx.db
      .query("items")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const revisions = await ctx.db
      .query("revisions")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const responses = await ctx.db
      .query("responses")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const placements = await ctx.db
      .query("placements")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const events = await ctx.db
      .query("events")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const operations = await ctx.db
      .query("operations")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    const checkpoints = [];
    for (const item of items) {
      const checkpoint = await ctx.db
        .query("workflowCheckpoints")
        .withIndex("by_item", (q) => q.eq("itemKey", item.decisionKey))
        .unique();
      if (checkpoint) {
        checkpoints.push({
          itemId: item._id,
          decisionKey: item.decisionKey,
          runId: checkpoint.runId,
          workflowId: checkpoint.workflowId,
          status: checkpoint.status,
          step: checkpoint.step,
          version: checkpoint.version,
          snapshotRunId: checkpoint.snapshot?.runId ?? null,
          snapshotStatus: checkpoint.snapshot?.status ?? null,
          suspendedPaths: checkpoint.snapshot?.suspendedPaths ?? null,
          result: checkpoint.snapshot?.result ?? null,
        });
      }
    }
    return {
      room: {
        id: room._id,
        locator: room.locator,
        mode: room.mode,
        status: room.status,
        ownerSession: room.ownerSession,
        volunteerSession: room.volunteerSession ?? null,
        changeCounter: room.changeCounter,
        nextEventOrdinal: room.nextEventOrdinal,
        wait: room.wait ?? null,
        createdAt: room.createdAt,
        updatedAt: room.updatedAt,
        expiresAt: room.expiresAt,
      },
      items: items.map((item) => ({
        id: item._id,
        slot: item.slot,
        label: item.label,
        currentRevisionId: item.currentRevisionId,
        nextRevisionNumber: item.nextRevisionNumber,
        decisionKey: item.decisionKey,
        activeRunId: item.activeRunId ?? null,
        runStatus: item.runStatus,
        pendingStep: item.pendingStep,
        currentResponseId: item.currentResponseId ?? null,
        currentPlacementId: item.currentPlacementId ?? null,
        deferred: item.deferred ?? null,
      })),
      revisions: revisions.map((revision) => ({
        id: revision._id,
        itemId: revision.itemId,
        revisionId: revision.revisionId,
        revisionNumber: revision.revisionNumber,
        label: revision.label,
        text: revision.text,
        source: revision.source,
        createdAt: revision.createdAt,
      })),
      responses: responses.map((response) => ({
        id: response._id,
        itemId: response.itemId,
        revisionId: response.revisionId,
        revisionNumber: response.revisionNumber,
        kind: response.kind,
        message: response.message ?? null,
        actorRole: response.actorRole,
        createdAt: response.createdAt,
      })),
      placements: placements.map((placement) => ({
        id: placement._id,
        itemId: placement.itemId,
        revisionId: placement.revisionId,
        revisionNumber: placement.revisionNumber,
        responseId: placement.responseId,
        createdAt: placement.createdAt,
      })),
      events: events
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((event) => ({
          id: event._id,
          ordinal: event.ordinal,
          type: event.type,
          itemId: event.itemId ?? null,
          revisionId: event.revisionId ?? null,
          revisionNumber: event.revisionNumber ?? null,
          role: event.role ?? null,
          responseId: event.responseId ?? null,
          placementId: event.placementId ?? null,
          operationId: event.operationId ?? null,
          createdAt: event.createdAt,
        })),
      operations: operations.map((operation) => ({
        id: operation._id,
        requestId: operation.requestId,
        fingerprint: operation.fingerprint,
        resultCode: operation.resultCode,
        createdAt: operation.createdAt,
      })),
      checkpoints,
    };
  },
});
