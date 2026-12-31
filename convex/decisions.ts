import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, query } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";

type DbReader = QueryCtx["db"] | MutationCtx["db"];
type Role = "organizer" | "volunteer";
type ActorError = { ok: false; error: { code: string; message: string; field?: string } };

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
const stepValidator = v.union(v.literal("await-reply"), v.literal("review-change"), v.null());
const checkpointStatusValidator = v.union(
  v.literal("suspended"),
  v.literal("success"),
  v.literal("failed"),
  v.literal("canceled"),
);

const MAX_LABEL = 48;
const MAX_QUESTION = 240;
const MAX_MESSAGE = 320;

function fail(code: string, message: string, field?: string): ActorError {
  return { ok: false, error: field ? { code, message, field } : { code, message } };
}

async function getSession(db: DbReader, tokenDigest: string, now: number) {
  const session = await db
    .query("sessions")
    .withIndex("by_digest", (q) => q.eq("tokenDigest", tokenDigest))
    .unique();
  if (!session || session.expiresAt <= now) return null;
  return session;
}

async function getRoom(db: DbReader, locator: string) {
  return await db
    .query("rooms")
    .withIndex("by_locator", (q) => q.eq("locator", locator))
    .unique();
}

type Resolved = { ok: true; session: Doc<"sessions">; room: Doc<"rooms">; role: Role };

async function resolveActorDb(
  db: DbReader,
  sessionDigest: string,
  locator: string,
  now: number,
  requestedRole?: Role,
): Promise<Resolved | ActorError> {
  const session = await getSession(db, sessionDigest, now);
  if (!session) return fail("session-expired", "This browser session has ended. Start a new exercise.");
  const room = await getRoom(db, locator);
  if (!room) return fail("not-found", "That roster is not available.");
  if (room.status !== "active") return fail("ended", "That exercise has ended.");
  if (room.expiresAt <= now) return fail("expired", "That exercise has expired.");
  let role: Role;
  if (room.mode === "practice") {
    if (room.ownerSession !== session._id) return fail("forbidden", "You do not have a seat in this exercise.");
    role = requestedRole ?? "organizer";
  } else if (room.ownerSession === session._id) {
    role = "organizer";
    if (requestedRole && requestedRole !== "organizer") {
      return fail("forbidden", "Only the volunteer can do that.");
    }
  } else if (room.volunteerSession === session._id) {
    role = "volunteer";
    if (requestedRole && requestedRole !== "volunteer") {
      return fail("forbidden", "Only the organizer can do that.");
    }
  } else {
    return fail("forbidden", "You do not have a seat in this exercise.");
  }
  return { ok: true, session, room, role };
}

async function commitRoomChange(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  patch: Partial<Doc<"rooms">>,
  event: {
    type: string;
    itemId?: Id<"items">;
    revisionId?: string;
    revisionNumber?: number;
    role?: Role;
    responseId?: Id<"responses">;
    placementId?: Id<"placements">;
    operationId?: string;
  },
  now: number,
) {
  const ordinal = room.nextEventOrdinal;
  await ctx.db.insert("events", {
    roomId: room._id,
    ordinal,
    type: event.type,
    ...(event.itemId ? { itemId: event.itemId } : {}),
    ...(event.revisionId ? { revisionId: event.revisionId } : {}),
    ...(event.revisionNumber !== undefined ? { revisionNumber: event.revisionNumber } : {}),
    ...(event.role ? { role: event.role } : {}),
    ...(event.responseId ? { responseId: event.responseId } : {}),
    ...(event.placementId ? { placementId: event.placementId } : {}),
    ...(event.operationId ? { operationId: event.operationId } : {}),
    createdAt: now,
  });
  await ctx.db.patch("rooms", room._id, {
    ...patch,
    changeCounter: room.changeCounter + 1,
    nextEventOrdinal: ordinal + 1,
    updatedAt: now,
  });
}

async function getOperation(
  db: DbReader,
  actorSession: Id<"sessions">,
  requestId: string,
) {
  return await db
    .query("operations")
    .withIndex("by_actor_request", (q) =>
      q.eq("actorSession", actorSession).eq("requestId", requestId),
    )
    .unique();
}

async function insertOperation(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  actorSession: Id<"sessions">,
  requestId: string,
  fingerprint: string,
  resultCode: string,
  now: number,
) {
  await ctx.db.insert("operations", {
    roomId: room._id,
    actorSession,
    requestId,
    fingerprint,
    resultCode,
    createdAt: now,
    expiresAt: room.expiresAt + 24 * 60 * 60 * 1000,
  });
}

async function duplicateOperation(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  actorSession: Id<"sessions">,
  requestId: string,
  fingerprint: string,
) {
  const existing = await getOperation(ctx.db, actorSession, requestId);
  if (!existing) return null;
  if (existing.roomId !== room._id || existing.fingerprint !== fingerprint) {
    return fail("request-reused", "That request identifier was already used for something else.");
  }
  return { ok: true as const, deduped: true as const };
}

function validateLabel(label: string): ActorError | null {
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > MAX_LABEL) {
    return fail("invalid-label", `Use a short shift name, up to ${MAX_LABEL} characters.`, "label");
  }
  return null;
}

function validateText(text: string): ActorError | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_QUESTION) {
    return fail("invalid-question", `Use a question up to ${MAX_QUESTION} characters.`, "text");
  }
  return null;
}

function validateMessage(message?: string): ActorError | null {
  if (message !== undefined && message.trim().length > MAX_MESSAGE) {
    return fail("invalid-message", `Keep your note up to ${MAX_MESSAGE} characters.`, "message");
  }
  return null;
}

export const ensureSession = internalMutation({
  args: {
    tokenDigest: v.string(),
    now: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    if (!args.tokenDigest || args.tokenDigest.length < 32 || !Number.isFinite(args.now)) {
      return fail("invalid-session", "Could not establish a browser session.");
    }
    const existing = await ctx.db
      .query("sessions")
      .withIndex("by_digest", (q) => q.eq("tokenDigest", args.tokenDigest))
      .unique();
    if (existing) {
      if (existing.expiresAt < args.expiresAt) {
        await ctx.db.patch("sessions", existing._id, { expiresAt: args.expiresAt });
      }
      return { ok: true as const, sessionId: existing._id };
    }
    const sessionId = await ctx.db.insert("sessions", {
      tokenDigest: args.tokenDigest,
      createdAt: args.now,
      expiresAt: args.expiresAt,
    });
    return { ok: true as const, sessionId };
  },
});

export const sessionStatus = internalQuery({
  args: { tokenDigest: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    return !!(await getSession(ctx.db, args.tokenDigest, args.now));
  },
});

export const createRoom = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    changeKey: v.string(),
    mode: v.union(v.literal("shared"), v.literal("practice")),
    expiresAt: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const session = await getSession(ctx.db, args.sessionDigest, args.now);
    if (!session) return fail("session-expired", "This browser session has ended.");
    if (await getRoom(ctx.db, args.locator)) return fail("collision", "Please try starting the exercise again.");
    const duplicateKey = await ctx.db
      .query("rooms")
      .withIndex("by_changeKey", (q) => q.eq("changeKey", args.changeKey))
      .unique();
    if (duplicateKey) return fail("collision", "Please try starting the exercise again.");
    await ctx.db.insert("rooms", {
      locator: args.locator,
      changeKey: args.changeKey,
      ownerSession: session._id,
      mode: args.mode,
      status: "active",
      changeCounter: 0,
      nextEventOrdinal: 0,
      createdAt: args.now,
      updatedAt: args.now,
      expiresAt: args.expiresAt,
    });
    return { ok: true as const, locator: args.locator };
  },
});

export const createInvite = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    tokenDigest: v.string(),
    expiresAt: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, "organizer");
    if (!actor.ok) return actor;
    if (actor.room.mode !== "shared") {
      return fail("practice-room", "Practice rooms do not use invitations.");
    }
    if (actor.room.volunteerSession) {
      return fail("seat-taken", "The volunteer seat has already been claimed.");
    }
    const oldInvites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", actor.room._id))
      .collect();
    for (const invite of oldInvites) {
      if (!invite.usedAt && !invite.revokedAt) {
        await ctx.db.patch("invites", invite._id, { revokedAt: args.now });
      }
    }
    await ctx.db.insert("invites", {
      roomId: actor.room._id,
      tokenDigest: args.tokenDigest,
      createdAt: args.now,
      expiresAt: args.expiresAt,
    });
    return { ok: true as const, expiresAt: args.expiresAt };
  },
});

export const redeemInvite = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    tokenDigest: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const session = await getSession(ctx.db, args.sessionDigest, args.now);
    if (!session) return fail("session-expired", "This browser session has ended. Open the invitation again.");
    const room = await getRoom(ctx.db, args.locator);
    if (!room) return fail("not-found", "That invitation is not available.");
    if (room.status !== "active") return fail("ended", "That exercise has ended.");
    if (room.expiresAt <= args.now) return fail("expired", "That exercise has expired.");
    if (room.mode !== "shared") return fail("practice-room", "That invitation is not for a shared exercise.");
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_digest", (q) => q.eq("tokenDigest", args.tokenDigest))
      .unique();
    if (!invite || invite.roomId !== room._id) return fail("invite-invalid", "That invitation is not valid.");
    if (invite.revokedAt) return fail("invite-invalid", "That invitation has been replaced. Ask for a new one.");
    if (invite.expiresAt <= args.now) return fail("invite-expired", "That invitation has expired. Ask for a new one.");
    if (room.ownerSession === session._id) {
      return fail("already-organizer", "You are the organizer. Open the invitation in the volunteer’s browser.");
    }
    if (room.volunteerSession) {
      if (room.volunteerSession === session._id) return { ok: true as const, role: "volunteer" as const };
      return fail("seat-taken", "The volunteer seat has already been claimed.");
    }
    if (invite.usedAt) return fail("invite-used", "That invitation has already been used. Ask for a new one.");
    await ctx.db.patch("invites", invite._id, {
      usedAt: args.now,
      usedBySession: session._id,
    });
    await commitRoomChange(
      ctx,
      room,
      { volunteerSession: session._id },
      { type: "invite_redeemed", role: "volunteer" },
      args.now,
    );
    return { ok: true as const, role: "volunteer" as const };
  },
});

export const pulse = query({
  args: { changeKey: v.string() },
  handler: async (ctx, args) => {
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_changeKey", (q) => q.eq("changeKey", args.changeKey))
      .unique();
    if (!room) return null;
    return { counter: room.changeCounter, status: room.status };
  },
});

export const resolveActor = internalQuery({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    now: v.number(),
    role: v.optional(roleValidator),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    return {
      ok: true as const,
      actor: {
        sessionId: actor.session._id,
        roomId: actor.room._id,
        locator: actor.room.locator,
        mode: actor.room.mode,
        role: actor.role,
        expiresAt: actor.room.expiresAt,
        changeCounter: actor.room.changeCounter,
      },
    };
  },
});

export const commandContext = internalQuery({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    now: v.number(),
    role: v.optional(roleValidator),
    itemId: v.optional(v.string()),
    requestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    const items = await ctx.db
      .query("items")
      .withIndex("by_room", (q) => q.eq("roomId", actor.room._id))
      .collect();
    const revisions = await ctx.db
      .query("revisions")
      .withIndex("by_room", (q) => q.eq("roomId", actor.room._id))
      .collect();
    let item: Doc<"items"> | null = null;
    if (args.itemId) {
      const normalized = ctx.db.normalizeId("items", args.itemId);
      if (normalized) {
        const candidate = await ctx.db.get("items", normalized);
        if (candidate && candidate.roomId === actor.room._id) item = candidate;
      }
    }
    let checkpoint: {
      version: number;
      runId: string;
      status: "suspended" | "success" | "failed" | "canceled";
      step: "await-reply" | "review-change" | null;
    } | null = null;
    if (item) {
      const cp = await ctx.db
        .query("workflowCheckpoints")
        .withIndex("by_item", (q) => q.eq("itemKey", item.decisionKey))
        .unique();
      if (cp) {
        checkpoint = { version: cp.version, runId: cp.runId, status: cp.status, step: cp.step };
      }
    }
    let operation: { roomId: string; fingerprint: string; resultCode: string } | null = null;
    if (args.requestId) {
      const op = await getOperation(ctx.db, actor.session._id, args.requestId);
      if (op) operation = { roomId: op.roomId, fingerprint: op.fingerprint, resultCode: op.resultCode };
    }
    return {
      ok: true as const,
      actor: {
        sessionId: actor.session._id,
        roomId: actor.room._id,
        locator: actor.room.locator,
        mode: actor.room.mode,
        role: actor.role,
        wait: actor.room.wait ?? null,
        expiresAt: actor.room.expiresAt,
      },
      item: item
        ? {
            id: item._id,
            slot: item.slot,
            label: item.label,
            currentRevisionId: item.currentRevisionId,
            nextRevisionNumber: item.nextRevisionNumber,
            decisionKey: item.decisionKey,
            activeRunId: item.activeRunId ?? null,
            runStatus: item.runStatus,
            pendingStep: item.pendingStep,
            deferred: item.deferred ?? null,
            currentResponseId: item.currentResponseId ?? null,
            currentPlacementId: item.currentPlacementId ?? null,
          }
        : null,
      items: items.map((i) => ({
        id: i._id,
        slot: i.slot,
        currentRevisionId: i.currentRevisionId,
        pendingStep: i.pendingStep,
        runStatus: i.runStatus,
      })),
      revisions: revisions.map((r) => ({
        revisionId: r.revisionId,
        revisionNumber: r.revisionNumber,
        itemId: r.itemId,
      })),
      checkpoint,
      operation,
    };
  },
});

export const view = internalQuery({
  args: { sessionDigest: v.string(), locator: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now);
    if (!actor.ok) return actor;
    const { room, role } = actor;
    const items = await ctx.db
      .query("items")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    items.sort((a, b) => a.slot - b.slot);
    const roomEvents = await ctx.db
      .query("events")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .take(256);
    const itemViews = [];
    for (const item of items) {
      const revisions = await ctx.db
        .query("revisions")
        .withIndex("by_item", (q) => q.eq("itemId", item._id))
        .take(16);
      revisions.sort((a, b) => a.revisionNumber - b.revisionNumber);
      const responses = await ctx.db
        .query("responses")
        .withIndex("by_item", (q) => q.eq("itemId", item._id))
        .take(64);
      const placements = await ctx.db
        .query("placements")
        .withIndex("by_item", (q) => q.eq("itemId", item._id))
        .take(32);
      const currentRevision = revisions.find((r) => r.revisionId === item.currentRevisionId);
      if (!currentRevision) throw new Error("ROOM_ITEM_MISSING_CURRENT_REVISION");
      const currentResponse = item.currentResponseId
        ? await ctx.db.get("responses", item.currentResponseId)
        : null;
      const currentPlacement = item.currentPlacementId
        ? await ctx.db.get("placements", item.currentPlacementId)
        : null;
      const covered =
        !!currentResponse &&
        currentResponse.kind === "current_yes" &&
        currentResponse.revisionId === item.currentRevisionId &&
        !!currentPlacement &&
        currentPlacement.revisionId === item.currentRevisionId &&
        currentPlacement.responseId === currentResponse._id;
      const withdrawalByRevision = new Map<string, number>();
      for (const event of roomEvents) {
        if (
          event.itemId === item._id &&
          event.type === "withdrawn" &&
          event.revisionId
        ) {
          withdrawalByRevision.set(event.revisionId, event.createdAt);
        }
      }
      const currentWithdrawnAt = withdrawalByRevision.get(item.currentRevisionId);
      const status = covered
        ? "covered"
        : currentResponse?.kind === "current_yes"
          ? "awaiting-save"
          : currentResponse?.kind === "decline"
            ? "declined"
            : currentWithdrawnAt
              ? "withdrawn"
              : "open";
      const deferredRevision = item.deferred
        ? revisions.find((r) => r.revisionId === item.deferred?.revisionId)
        : undefined;
      itemViews.push({
        id: item._id,
        slot: item.slot,
        label: item.label,
        currentRevisionId: item.currentRevisionId,
        currentRevisionNumber: currentRevision.revisionNumber,
        currentText: currentRevision.text,
        currentSource: currentRevision.source,
        status: status === "awaiting-save" ? "awaiting-save" : status,
        ...(currentResponse
          ? {
              currentResponse: {
                id: currentResponse._id,
                kind: currentResponse.kind,
                ...(currentResponse.message ? { message: currentResponse.message } : {}),
                revisionId: currentResponse.revisionId,
                revisionNumber: currentResponse.revisionNumber,
                createdAt: currentResponse.createdAt,
              },
            }
          : {}),
        ...(currentPlacement
          ? {
              currentPlacement: {
                id: currentPlacement._id,
                revisionId: currentPlacement.revisionId,
                revisionNumber: currentPlacement.revisionNumber,
                responseId: currentPlacement.responseId,
                createdAt: currentPlacement.createdAt,
              },
            }
          : {}),
        ...(item.deferred && deferredRevision
          ? {
              deferred: {
                revisionId: item.deferred.revisionId,
                revisionNumber: deferredRevision.revisionNumber,
                since: item.deferred.since,
              },
            }
          : {}),
        ...(currentWithdrawnAt
          ? {
              withdrawn: {
                revisionId: item.currentRevisionId,
                revisionNumber: currentRevision.revisionNumber,
                at: currentWithdrawnAt,
              },
            }
          : {}),
        pendingStep: item.pendingStep,
        history: revisions.map((revision) => ({
          revisionId: revision.revisionId,
          revisionNumber: revision.revisionNumber,
          label: revision.label,
          text: revision.text,
          source: revision.source,
          createdAt: revision.createdAt,
          ...(withdrawalByRevision.has(revision.revisionId)
            ? { withdrawnAt: withdrawalByRevision.get(revision.revisionId) }
            : {}),
          responses: responses
            .filter((r) => r.revisionId === revision.revisionId)
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((r) => ({
              id: r._id,
              kind: r.kind,
              ...(r.message ? { message: r.message } : {}),
              revisionId: r.revisionId,
              revisionNumber: r.revisionNumber,
              createdAt: r.createdAt,
            })),
          placements: placements
            .filter((p) => p.revisionId === revision.revisionId)
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((p) => ({
              id: p._id,
              revisionId: p.revisionId,
              revisionNumber: p.revisionNumber,
              responseId: p.responseId,
              createdAt: p.createdAt,
            })),
        })),
      });
    }
    return {
      ok: true as const,
      view: {
        locator: room.locator,
        mode: room.mode,
        role: room.mode === "practice" ? ("practice" as const) : role,
        changeKey: room.changeKey,
        changeCounter: room.changeCounter,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
        canInvite: room.mode === "shared" && role === "organizer",
        otherPresent: room.mode === "shared" && !!room.volunteerSession,
        ...(room.wait
          ? {
              wait: {
                itemId: room.wait.itemId,
                revisionId: room.wait.revisionId,
                setByRole: room.wait.setByRole,
                since: room.wait.since,
              },
            }
          : {}),
        items: itemViews,
      },
    };
  },
});

export const applySimpleCommand = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    type: v.union(
      v.literal("wait"),
      v.literal("releaseWait"),
      v.literal("defer"),
      v.literal("save"),
      v.literal("withdraw"),
    ),
    requestId: v.string(),
    fingerprint: v.string(),
    role: v.optional(roleValidator),
    itemId: v.optional(v.string()),
    revisionId: v.optional(v.string()),
    responseId: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    const { room, role } = actor;
    if (!args.requestId || args.requestId.length > 120) return fail("invalid-request", "Missing request identifier.");
    const duplicate = await duplicateOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint);
    if (duplicate) return duplicate;
    const item = args.itemId ? ctx.db.normalizeId("items", args.itemId) : null;
    const itemDoc = item ? await ctx.db.get("items", item) : null;
    if (args.type !== "releaseWait" && (!itemDoc || itemDoc.roomId !== room._id)) {
      return fail("item-not-found", "That shift is not in this roster.");
    }
    if (itemDoc && itemDoc.roomId !== room._id) return fail("item-not-found", "That shift is not in this roster.");

    if (args.type === "wait") {
      if (role !== "volunteer") return fail("forbidden", "Only the volunteer can ask the room to wait.");
      if (!itemDoc || !args.revisionId || itemDoc.currentRevisionId !== args.revisionId) {
        return fail("stale-revision", "That question changed. Check the current wording first.");
      }
      if (itemDoc.pendingStep !== "await-reply" || itemDoc.runStatus !== "suspended") {
        return fail("wrong-step", "This shift is waiting for a different step.");
      }
      await commitRoomChange(
        ctx,
        room,
        { wait: { itemId: itemDoc._id, revisionId: args.revisionId, setByRole: "volunteer", since: args.now } },
        { type: "wait_set", itemId: itemDoc._id, revisionId: args.revisionId, role },
        args.now,
      );
      await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
      return { ok: true as const };
    }

    if (args.type === "releaseWait") {
      if (role !== "volunteer") return fail("forbidden", "Only the volunteer can release a wait.");
      if (!room.wait) return fail("no-wait", "The room is not waiting.");
      if (args.itemId && room.wait.itemId !== args.itemId) return fail("wrong-item", "That wait is for another shift.");
      if (args.revisionId && room.wait.revisionId !== args.revisionId) return fail("stale-revision", "That wait was for earlier wording.");
      await commitRoomChange(
        ctx,
        room,
        { wait: undefined },
        { type: "wait_released", itemId: room.wait.itemId, revisionId: room.wait.revisionId, role },
        args.now,
      );
      await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
      return { ok: true as const };
    }

    if (!itemDoc) return fail("item-not-found", "That shift is not in this roster.");

    if (args.type === "defer") {
      if (role !== "volunteer") return fail("forbidden", "Only the volunteer can defer a reply.");
      if (!args.revisionId || itemDoc.currentRevisionId !== args.revisionId) {
        return fail("stale-revision", "That question changed. Check the current wording first.");
      }
      if (itemDoc.pendingStep !== "await-reply" || itemDoc.runStatus !== "suspended") {
        return fail("wrong-step", "This shift is waiting for a different step.");
      }
      await ctx.db.patch("items", itemDoc._id, {
        deferred: { revisionId: args.revisionId, since: args.now },
        updatedAt: args.now,
      });
      await commitRoomChange(
        ctx,
        room,
        {},
        { type: "deferred", itemId: itemDoc._id, revisionId: args.revisionId, role },
        args.now,
      );
      await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
      return { ok: true as const };
    }

    if (args.type === "withdraw") {
      if (role !== "volunteer") return fail("forbidden", "Only the volunteer can withdraw their reply.");
      if (!itemDoc.currentResponseId) return fail("no-response", "There is no current reply to withdraw.");
      const response = await ctx.db.get("responses", itemDoc.currentResponseId);
      if (!response || response.kind !== "current_yes") {
        return fail("no-response", "There is no current yes to withdraw.");
      }
      await ctx.db.patch("items", itemDoc._id, {
        currentResponseId: undefined,
        currentPlacementId: undefined,
        updatedAt: args.now,
      });
      await commitRoomChange(
        ctx,
        room,
        {},
        { type: "withdrawn", itemId: itemDoc._id, revisionId: itemDoc.currentRevisionId, role },
        args.now,
      );
      await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
      return { ok: true as const };
    }

    // save
    if (role !== "organizer") return fail("forbidden", "Only the organizer can save an assignment.");
    if (room.wait) return fail("wait-blocked", "The volunteer asked the room to wait. Continue when they release it.");
    if (!args.revisionId || itemDoc.currentRevisionId !== args.revisionId) {
      return fail("stale-revision", "That question changed. Check the current wording before saving.");
    }
    if (itemDoc.runStatus !== "success" || itemDoc.pendingStep !== null) {
      return fail("workflow-pending", "The current answer has not completed its required step.");
    }
    if (!args.responseId || !itemDoc.currentResponseId) {
      return fail("no-response", "The volunteer has not given a current yes for this wording.");
    }
    const normalizedResponse = ctx.db.normalizeId("responses", args.responseId);
    if (!normalizedResponse || normalizedResponse !== itemDoc.currentResponseId) {
      return fail("stale-response", "That reply is not the current reply for this wording.");
    }
    const response = await ctx.db.get("responses", normalizedResponse);
    if (
      !response ||
      response.itemId !== itemDoc._id ||
      response.kind !== "current_yes" ||
      response.revisionId !== itemDoc.currentRevisionId
    ) {
      return fail("no-current-yes", "A current yes for this exact wording is required before saving.");
    }
    if (itemDoc.currentPlacementId) {
      const existingPlacement = await ctx.db.get("placements", itemDoc.currentPlacementId);
      if (
        existingPlacement &&
        existingPlacement.responseId === response._id &&
        existingPlacement.revisionId === itemDoc.currentRevisionId
      ) {
        await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
        return { ok: true as const };
      }
      return fail("already-covered", "This wording is already covered. Change the question to ask again.");
    }
    const revision = await ctx.db
      .query("revisions")
      .withIndex("by_revision", (q) => q.eq("revisionId", itemDoc.currentRevisionId))
      .unique();
    if (!revision || revision.itemId !== itemDoc._id) return fail("revision-not-found", "That wording is not available.");
    const placementId = await ctx.db.insert("placements", {
      roomId: room._id,
      itemId: itemDoc._id,
      revisionId: itemDoc.currentRevisionId,
      revisionNumber: revision.revisionNumber,
      responseId: response._id,
      actorSession: actor.session._id,
      createdAt: args.now,
    });
    await ctx.db.patch("items", itemDoc._id, { currentPlacementId: placementId, updatedAt: args.now });
    await commitRoomChange(
      ctx,
      room,
      {},
      {
        type: "placement",
        itemId: itemDoc._id,
        revisionId: itemDoc.currentRevisionId,
        revisionNumber: revision.revisionNumber,
        role,
        responseId: response._id,
        placementId,
      },
      args.now,
    );
    await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
    return { ok: true as const };
  },
});

export const commitPropose = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    role: v.optional(roleValidator),
    type: v.union(v.literal("propose"), v.literal("edit")),
    requestId: v.string(),
    fingerprint: v.string(),
    itemId: v.optional(v.string()),
    expectedRevisionId: v.optional(v.string()),
    slot: v.optional(v.number()),
    label: v.string(),
    text: v.string(),
    source: sourceValidator,
    revisionId: v.string(),
    revisionNumber: v.number(),
    runId: v.string(),
    decisionKey: v.string(),
    checkpointSnapshot: v.any(),
    checkpointStatus: checkpointStatusValidator,
    checkpointStep: stepValidator,
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    const { room, role } = actor;
    if (role !== "organizer") return fail("forbidden", "Only the organizer can propose a question.");
    if (room.wait) return fail("wait-blocked", "The volunteer asked the room to wait. Continue when they release it.");
    const labelError = validateLabel(args.label);
    if (labelError) return labelError;
    const textError = validateText(args.text);
    if (textError) return textError;
    if (args.checkpointStatus !== "suspended" || args.checkpointStep !== "await-reply") {
      return fail("workflow-invalid", "The decision workflow did not pause for a reply.");
    }
    if (!args.checkpointSnapshot || args.checkpointSnapshot.runId !== args.runId) {
      return fail("workflow-invalid", "The workflow checkpoint is missing or does not match.");
    }
    const duplicate = await duplicateOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint);
    if (duplicate) return duplicate;
    const label = args.label.trim();
    const text = args.text.trim();

    if (args.type === "propose") {
      const existingItem = await ctx.db
        .query("items")
        .withIndex("by_decision", (q) => q.eq("decisionKey", args.decisionKey))
        .unique();
      if (existingItem) return fail("collision", "Please try that question again.");
      if (args.slot !== 0 && args.slot !== 1) return fail("invalid-slot", "Choose one of the two shift rows.");
      const occupied = await ctx.db
        .query("items")
        .withIndex("by_room_slot", (q) => q.eq("roomId", room._id).eq("slot", args.slot as number))
        .unique();
      if (occupied) return fail("slot-used", "That shift row already has a question.");
      const existingCount = (await ctx.db
        .query("items")
        .withIndex("by_room", (q) => q.eq("roomId", room._id))
        .collect()).length;
      if (existingCount >= 2) return fail("room-full", "This exercise already has two shifts.");
      const itemId = await ctx.db.insert("items", {
        roomId: room._id,
        slot: args.slot,
        label,
        currentRevisionId: args.revisionId,
        nextRevisionNumber: 2,
        decisionKey: args.decisionKey,
        activeRunId: args.runId,
        runStatus: "suspended",
        pendingStep: "await-reply",
        createdAt: args.now,
        updatedAt: args.now,
      });
      await ctx.db.insert("revisions", {
        roomId: room._id,
        itemId,
        revisionId: args.revisionId,
        revisionNumber: 1,
        label,
        text,
        source: args.source,
        createdByRole: role,
        createdAt: args.now,
      });
      await ctx.db.insert("workflowCheckpoints", {
        itemKey: args.decisionKey,
        runId: args.runId,
        workflowId: "still-open-decision",
        status: args.checkpointStatus,
        step: args.checkpointStep,
        snapshot: args.checkpointSnapshot,
        version: 1,
        createdAt: args.now,
        updatedAt: args.now,
      });
      await commitRoomChange(
        ctx,
        room,
        {},
        { type: "proposed", itemId, revisionId: args.revisionId, revisionNumber: 1, role },
        args.now,
      );
      await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
      return { ok: true as const };
    }

    // edit
    const normalizedItem = args.itemId ? ctx.db.normalizeId("items", args.itemId) : null;
    const item = normalizedItem ? await ctx.db.get("items", normalizedItem) : null;
    if (!item || item.roomId !== room._id) return fail("item-not-found", "That shift is not in this roster.");
    if (!args.expectedRevisionId || item.currentRevisionId !== args.expectedRevisionId) {
      return fail("stale-revision", "That question changed while you were editing. Check the latest wording.");
    }
    if (item.nextRevisionNumber > 8) return fail("revision-limit", "This shift has reached its limit of eight versions.");
    const checkpoint = await ctx.db
      .query("workflowCheckpoints")
      .withIndex("by_item", (q) => q.eq("itemKey", item.decisionKey))
      .unique();
    if (!checkpoint) return fail("workflow-missing", "The decision workflow is unavailable for this shift.");
    const revisionNumber = item.nextRevisionNumber;
    await ctx.db.insert("revisions", {
      roomId: room._id,
      itemId: item._id,
      revisionId: args.revisionId,
      revisionNumber,
      label,
      text,
      source: args.source,
      createdByRole: role,
      createdAt: args.now,
    });
    await ctx.db.patch("items", item._id, {
      label,
      currentRevisionId: args.revisionId,
      nextRevisionNumber: revisionNumber + 1,
      activeRunId: args.runId,
      runStatus: "suspended",
      pendingStep: "await-reply",
      currentResponseId: undefined,
      currentPlacementId: undefined,
      updatedAt: args.now,
    });
    await ctx.db.patch("workflowCheckpoints", checkpoint._id, {
      runId: args.runId,
      status: args.checkpointStatus,
      step: args.checkpointStep,
      snapshot: args.checkpointSnapshot,
      version: checkpoint.version + 1,
      updatedAt: args.now,
    });
    await commitRoomChange(
      ctx,
      room,
      {},
      {
        type: "edited",
        itemId: item._id,
        revisionId: args.revisionId,
        revisionNumber,
        role,
      },
      args.now,
    );
    await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
    return { ok: true as const };
  },
});

export const commitReply = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    role: v.optional(roleValidator),
    requestId: v.string(),
    fingerprint: v.string(),
    itemId: v.string(),
    runId: v.string(),
    checkpointSnapshot: v.any(),
    checkpointStatus: checkpointStatusValidator,
    checkpointStep: stepValidator,
    expectedCheckpointVersion: v.number(),
    responseKind: responseKindValidator,
    responseRevisionId: v.string(),
    responseRevisionNumber: v.number(),
    message: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    const { room, role } = actor;
    if (role !== "volunteer") return fail("forbidden", "Only the volunteer can answer the question.");
    const messageError = validateMessage(args.message);
    if (messageError) return messageError;
    if (args.responseKind === "correction" && !args.message?.trim()) {
      return fail("invalid-message", "Add the correction to send, or choose a plain yes or no.", "message");
    }
    const normalizedItem = ctx.db.normalizeId("items", args.itemId);
    const item = normalizedItem ? await ctx.db.get("items", normalizedItem) : null;
    if (!item || item.roomId !== room._id) return fail("item-not-found", "That shift is not in this roster.");
    if (!args.checkpointSnapshot || args.checkpointSnapshot.runId !== args.runId) {
      return fail("workflow-invalid", "The workflow checkpoint is missing or does not match.");
    }
    const duplicate = await duplicateOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint);
    if (duplicate) return duplicate;
    const checkpoint = await ctx.db
      .query("workflowCheckpoints")
      .withIndex("by_item", (q) => q.eq("itemKey", item.decisionKey))
      .unique();
    if (
      !checkpoint ||
      checkpoint.runId !== args.runId ||
      checkpoint.version !== args.expectedCheckpointVersion
    ) {
      return fail("workflow-stale", "The decision changed. Check the current question and try again.");
    }
    const revision = await ctx.db
      .query("revisions")
      .withIndex("by_revision", (q) => q.eq("revisionId", args.responseRevisionId))
      .unique();
    if (!revision || revision.itemId !== item._id || revision.revisionNumber !== args.responseRevisionNumber) {
      return fail("revision-not-found", "That wording is not available for a reply.");
    }
    const message = args.message?.trim();
    const isHistorical = args.responseKind === "historical_yes";
    if (isHistorical) {
      if (args.responseRevisionId === item.currentRevisionId) {
        return fail("not-historical", "A reply for the current wording is not a historical reply.");
      }
      if (args.checkpointStatus !== "suspended" || args.checkpointStep !== "review-change") {
        return fail("workflow-invalid", "The workflow did not pause for a fresh review.");
      }
      if (item.pendingStep !== "await-reply" || item.runStatus !== "suspended") {
        return fail("workflow-stale", "This shift is waiting for a different step.");
      }
    } else {
      if (args.responseRevisionId !== item.currentRevisionId) {
        return fail("stale-revision", "That reply is for an earlier question. Answer the current wording separately.");
      }
      if (args.checkpointStatus !== "success" || args.checkpointStep !== null) {
        return fail("workflow-invalid", "The workflow has not completed the current response.");
      }
      if (item.pendingStep === null) {
        return fail("wrong-step", "This shift is not waiting for a reply.");
      }
    }
    const responseId = await ctx.db.insert("responses", {
      roomId: room._id,
      itemId: item._id,
      revisionId: args.responseRevisionId,
      revisionNumber: args.responseRevisionNumber,
      kind: args.responseKind,
      ...(message ? { message } : {}),
      actorSession: actor.session._id,
      actorRole: role,
      createdAt: args.now,
    });
    if (isHistorical) {
      await ctx.db.patch("items", item._id, {
        deferred: item.deferred?.revisionId === args.responseRevisionId ? undefined : item.deferred,
        activeRunId: args.runId,
        runStatus: "suspended",
        pendingStep: "review-change",
        updatedAt: args.now,
      });
    } else if (args.responseKind === "correction") {
      await ctx.db.patch("items", item._id, {
        deferred: undefined,
        currentResponseId: undefined,
        currentPlacementId: undefined,
        activeRunId: args.runId,
        runStatus: "success",
        pendingStep: null,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.patch("items", item._id, {
        deferred: undefined,
        currentResponseId: responseId,
        currentPlacementId: undefined,
        activeRunId: args.runId,
        runStatus: "success",
        pendingStep: null,
        updatedAt: args.now,
      });
    }
    await ctx.db.patch("workflowCheckpoints", checkpoint._id, {
      runId: args.runId,
      status: args.checkpointStatus,
      step: args.checkpointStep,
      snapshot: args.checkpointSnapshot,
      version: checkpoint.version + 1,
      updatedAt: args.now,
    });
    const releasesMatchingWait =
      !isHistorical &&
      !!room.wait &&
      room.wait.itemId === item._id &&
      room.wait.revisionId === item.currentRevisionId;
    await commitRoomChange(
      ctx,
      room,
      releasesMatchingWait ? { wait: undefined } : {},
      {
        type: isHistorical
          ? "reply_historical"
          : args.responseKind === "correction"
            ? "reply_correction"
            : args.responseKind === "current_yes"
              ? "reply_current_yes"
              : "reply_decline",
        itemId: item._id,
        revisionId: args.responseRevisionId,
        revisionNumber: args.responseRevisionNumber,
        role,
        responseId,
      },
      args.now,
    );
    await insertOperation(ctx, room, actor.session._id, args.requestId, args.fingerprint, "ok", args.now);
    return { ok: true as const };
  },
});

export const reserveSpeech = internalMutation({
  args: {
    sessionDigest: v.string(),
    locator: v.string(),
    role: v.optional(roleValidator),
    enabled: v.boolean(),
    budgetMicroUsd: v.number(),
    requestMicroUsd: v.number(),
    perMinute: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now, args.role);
    if (!actor.ok) return actor;
    if (actor.role !== "organizer") {
      return fail("forbidden", "Only the organizer can record a proposal.");
    }
    if (!args.enabled) {
      return fail("speech-disabled", "Voice transcription is not enabled. Type the question instead.");
    }
    if (
      !Number.isFinite(args.budgetMicroUsd) ||
      !Number.isFinite(args.requestMicroUsd) ||
      args.budgetMicroUsd <= 0 ||
      args.requestMicroUsd <= 0 ||
      !Number.isInteger(args.perMinute) ||
      args.perMinute < 1
    ) {
      return fail("speech-disabled", "Voice transcription is not enabled. Type the question instead.");
    }
    const rateKey = `speech-rate:${actor.session._id}`;
    const budgetKey = "speech-budget";
    const rate = await ctx.db
      .query("limits")
      .withIndex("by_key", (q) => q.eq("key", rateKey))
      .unique();
    const budget = await ctx.db
      .query("limits")
      .withIndex("by_key", (q) => q.eq("key", budgetKey))
      .unique();
    const withinWindow = !!rate && args.now - rate.windowStart < 60_000;
    const count = withinWindow ? rate.count : 0;
    if (count >= args.perMinute) {
      return fail("speech-rate", "Please wait a minute before recording another question.");
    }
    const reserved = budget?.reservedMicroUsd ?? 0;
    if (reserved + args.requestMicroUsd > args.budgetMicroUsd) {
      return fail("speech-budget", "Voice transcription has reached its usage limit. Type the question instead.");
    }
    if (rate) {
      await ctx.db.patch("limits", rate._id, {
        count: count + 1,
        windowStart: withinWindow ? rate.windowStart : args.now,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("limits", {
        key: rateKey,
        count: 1,
        windowStart: args.now,
        reservedMicroUsd: 0,
        updatedAt: args.now,
      });
    }
    if (budget) {
      await ctx.db.patch("limits", budget._id, {
        reservedMicroUsd: reserved + args.requestMicroUsd,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("limits", {
        key: budgetKey,
        count: 0,
        windowStart: args.now,
        reservedMicroUsd: args.requestMicroUsd,
        updatedAt: args.now,
      });
    }
    return { ok: true as const };
  },
});

export const endRoom = internalMutation({
  args: { sessionDigest: v.string(), locator: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const actor = await resolveActorDb(ctx.db, args.sessionDigest, args.locator, args.now);
    if (!actor.ok) return actor;
    const room = actor.room;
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
    for (const table of ["operations", "events", "placements", "responses", "revisions", "items", "invites"] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_room", (q) => q.eq("roomId", room._id))
        .collect();
      for (const row of rows) await ctx.db.delete(table, row._id);
    }
    await ctx.db.delete("rooms", room._id);
    return { ok: true as const };
  },
});
