import { internalMutation } from "./_generated/server";

/**
 * Bounded hourly cleanup for expired exercises and old browser sessions.
 * Access checks already refuse expired rooms immediately; this removes their rows.
 */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rooms = await ctx.db
      .query("rooms")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(10);
    for (const room of rooms) {
      const items = await ctx.db
        .query("items")
        .withIndex("by_room", (q) => q.eq("roomId", room._id))
        .collect();
      for (const item of items) {
        const checkpoint = await ctx.db
          .query("workflowCheckpoints")
          .withIndex("by_item", (q) => q.eq("itemKey", item.decisionKey))
          .unique();
        if (checkpoint) await ctx.db.delete("workflowCheckpoints", checkpoint._id);
      }
      for (const table of [
        "operations",
        "events",
        "placements",
        "responses",
        "revisions",
        "items",
        "invites",
      ] as const) {
        const rows = await ctx.db
          .query(table)
          .withIndex("by_room", (q) => q.eq("roomId", room._id))
          .collect();
        for (const row of rows) await ctx.db.delete(table, row._id);
      }
      await ctx.db.delete("rooms", room._id);
    }
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(50);
    for (const session of sessions) await ctx.db.delete("sessions", session._id);
    return { rooms: rooms.length, sessions: sessions.length };
  },
});
