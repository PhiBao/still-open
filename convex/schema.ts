import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const roleValidator = v.union(v.literal("organizer"), v.literal("volunteer"));
const modeValidator = v.union(v.literal("shared"), v.literal("practice"));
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

export default defineSchema({
  sessions: defineTable({
    tokenDigest: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_digest", ["tokenDigest"])
    .index("by_expiresAt", ["expiresAt"]),

  rooms: defineTable({
    locator: v.string(),
    changeKey: v.string(),
    ownerSession: v.id("sessions"),
    volunteerSession: v.optional(v.id("sessions")),
    mode: modeValidator,
    status: v.union(v.literal("active"), v.literal("ended")),
    changeCounter: v.number(),
    nextEventOrdinal: v.number(),
    wait: v.optional(
      v.object({
        itemId: v.id("items"),
        revisionId: v.string(),
        setByRole: roleValidator,
        since: v.number(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_locator", ["locator"])
    .index("by_changeKey", ["changeKey"])
    .index("by_expiresAt", ["expiresAt"]),

  invites: defineTable({
    roomId: v.id("rooms"),
    tokenDigest: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    usedBySession: v.optional(v.id("sessions")),
    revokedAt: v.optional(v.number()),
  })
    .index("by_digest", ["tokenDigest"])
    .index("by_room", ["roomId"]),

  items: defineTable({
    roomId: v.id("rooms"),
    slot: v.number(),
    label: v.string(),
    currentRevisionId: v.string(),
    nextRevisionNumber: v.number(),
    decisionKey: v.string(),
    activeRunId: v.optional(v.string()),
    runStatus: v.union(
      v.literal("suspended"),
      v.literal("success"),
      v.literal("failed"),
      v.literal("none"),
    ),
    pendingStep: stepValidator,
    currentResponseId: v.optional(v.id("responses")),
    currentPlacementId: v.optional(v.id("placements")),
    deferred: v.optional(
      v.object({
        revisionId: v.string(),
        since: v.number(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_room", ["roomId"])
    .index("by_room_slot", ["roomId", "slot"])
    .index("by_decision", ["decisionKey"]),

  revisions: defineTable({
    roomId: v.id("rooms"),
    itemId: v.id("items"),
    revisionId: v.string(),
    revisionNumber: v.number(),
    label: v.string(),
    text: v.string(),
    source: sourceValidator,
    createdByRole: roleValidator,
    createdAt: v.number(),
  })
    .index("by_item", ["itemId"])
    .index("by_room", ["roomId"])
    .index("by_revision", ["revisionId"]),

  responses: defineTable({
    roomId: v.id("rooms"),
    itemId: v.id("items"),
    revisionId: v.string(),
    revisionNumber: v.number(),
    kind: responseKindValidator,
    message: v.optional(v.string()),
    actorSession: v.id("sessions"),
    actorRole: roleValidator,
    createdAt: v.number(),
  })
    .index("by_item", ["itemId"])
    .index("by_room", ["roomId"])
    .index("by_item_revision", ["itemId", "revisionId"]),

  placements: defineTable({
    roomId: v.id("rooms"),
    itemId: v.id("items"),
    revisionId: v.string(),
    revisionNumber: v.number(),
    responseId: v.id("responses"),
    actorSession: v.id("sessions"),
    createdAt: v.number(),
  })
    .index("by_item", ["itemId"])
    .index("by_room", ["roomId"]),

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
    step: stepValidator,
    snapshot: v.any(),
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_item", ["itemKey"])
    .index("by_run", ["runId"]),

  events: defineTable({
    roomId: v.id("rooms"),
    ordinal: v.number(),
    type: v.string(),
    itemId: v.optional(v.id("items")),
    revisionId: v.optional(v.string()),
    revisionNumber: v.optional(v.number()),
    role: v.optional(roleValidator),
    responseId: v.optional(v.id("responses")),
    placementId: v.optional(v.id("placements")),
    operationId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_room_ordinal", ["roomId", "ordinal"])
    .index("by_room", ["roomId"]),

  operations: defineTable({
    roomId: v.id("rooms"),
    actorSession: v.id("sessions"),
    requestId: v.string(),
    fingerprint: v.string(),
    resultCode: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_actor_request", ["actorSession", "requestId"])
    .index("by_room", ["roomId"]),

  limits: defineTable({
    key: v.string(),
    count: v.number(),
    windowStart: v.number(),
    reservedMicroUsd: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),
});
