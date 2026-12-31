import { registerStaticRoutes } from "@convex-dev/static-hosting";
import { httpRouter } from "convex/server";
import { components, internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import type { ApiError } from "../shared/types";
import { WAV_MAX_DATA_BYTES, validateWav16k } from "../shared/wav";

const http = httpRouter();
const COOKIE_SECURE = "__Host-stillopen";
const COOKIE_DEV = "stillopen_dev";
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const INVITE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const ROOM_LIFETIME_SHARED_MS = 72 * 60 * 60 * 1000;
const ROOM_LIFETIME_PRACTICE_MS = 24 * 60 * 60 * 1000;
const MAX_JSON_BODY = 16 * 1024;
const CLIENT_HEADER = "x-still-open-client";
const MAX_SPEECH_BODY = WAV_MAX_DATA_BYTES + 2048;

type JsonObject = Record<string, unknown>;

function fail(code: string, message: string, field?: string): ApiError {
  return field ? { code, message, field } : { code, message };
}

function statusFor(code: string): number {
  if (code === "session-missing" || code === "session-expired") return 401;
  if (code === "forbidden" || code === "already-organizer") return 403;
  if (code === "not-found" || code === "item-not-found" || code === "revision-not-found") return 404;
  if (code === "expired" || code === "ended" || code === "invite-expired") return 410;
  if (code === "speech-rate" || code === "speech-budget") return 429;
  if (code === "speech-disabled") return 503;
  if (code === "speech-provider") return 502;
  if (
    code === "stale-revision" ||
    code === "stale-response" ||
    code === "workflow-stale" ||
    code === "request-reused" ||
    code === "wait-blocked" ||
    code === "wrong-step" ||
    code === "slot-used" ||
    code === "seat-taken" ||
    code === "invite-used" ||
    code === "invite-invalid" ||
    code === "already-covered" ||
    code === "no-response" ||
    code === "no-current-yes" ||
    code === "not-historical" ||
    code === "workflow-pending" ||
    code === "room-full" ||
    code === "revision-limit" ||
    code === "workflow-missing"
  ) {
    return 409;
  }
  return 400;
}

function json(data: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(extra ?? {}),
    },
  });
}

function errorResponse(error: ApiError) {
  return json({ ok: false, error }, statusFor(error.code));
}

function secureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

function cookieName(request: Request): string {
  return secureRequest(request) ? COOKIE_SECURE : COOKIE_DEV;
}

function parseCookies(request: Request): Map<string, string> {
  const result = new Map<string, string>();
  const raw = request.headers.get("cookie") ?? "";
  for (const piece of raw.split(";")) {
    const index = piece.indexOf("=");
    if (index <= 0) continue;
    const name = piece.slice(0, index).trim();
    const value = piece.slice(index + 1).trim();
    if (!name || !value) continue;
    try {
      result.set(name, decodeURIComponent(value));
    } catch {
      // Ignore malformed unrelated cookies.
    }
  }
  return result;
}

function getSessionToken(request: Request): string | null {
  const token = parseCookies(request).get(cookieName(request));
  if (!token || token.length < 32 || token.length > 100) return null;
  return token;
}

function randomToken(bytes = 32): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  let binary = "";
  for (const value of values) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function setSessionCookie(request: Request, token: string): string {
  const secure = secureRequest(request);
  const name = cookieName(request);
  const attributes = [
    `${name}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_LIFETIME_MS / 1000)}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const configured = env.APP_ORIGIN?.trim();
  if (configured) return configured;
  return new URL(request.url).origin;
}

function isTrustedWrite(request: Request): boolean {
  if (request.headers.get(CLIENT_HEADER) !== "web") return false;
  const origin = request.headers.get("origin");
  return !!origin && origin === allowedOrigin(request);
}

function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

async function readJson(request: Request): Promise<{ ok: true; body: JsonObject } | { ok: false; error: ApiError }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY) {
    return { ok: false, error: fail("body-too-large", "That request is too large.") };
  }
  const raw = await request.text();
  if (raw.length > MAX_JSON_BODY) return { ok: false, error: fail("body-too-large", "That request is too large.") };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: fail("invalid-json", "That request could not be read.") };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: fail("invalid-json", "That request could not be read.") };
  }
  return { ok: true, body: parsed as JsonObject };
}

function stringField(body: JsonObject, key: string, max: number, required = true): string | undefined | ApiError {
  const value = body[key];
  if (value === undefined) {
    return required ? fail("invalid-request", `Missing ${key}.`, key) : undefined;
  }
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    return fail("invalid-request", `Invalid ${key}.`, key);
  }
  return value;
}

function isApiError(value: unknown): value is ApiError {
  return !!value && typeof value === "object" && "code" in value && "message" in value;
}

function speechConfig() {
  const budgetMicroUsd = Number(env.SPEECH_BUDGET_MICRO_USD ?? "0");
  const requestMicroUsd = Number(env.SPEECH_MAX_MICRO_USD_PER_REQUEST ?? "0");
  const enabled =
    env.SPEECH_ENABLED === "true" &&
    !!env.DEEPGRAM_API_KEY &&
    Number.isFinite(budgetMicroUsd) &&
    budgetMicroUsd > 0 &&
    Number.isFinite(requestMicroUsd) &&
    requestMicroUsd > 0;
  return { enabled, budgetMicroUsd, requestMicroUsd };
}

http.route({
  path: "/api/health",
  method: "GET",
  handler: httpAction(async () => {
    return json({
      ok: true,
      service: "still-open",
      revision: env.BUILD_REVISION ?? "unknown",
      speechEnabled: speechConfig().enabled,
    });
  }),
});

http.route({
  path: "/api/speech",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.startsWith("audio/wav")) {
      return errorResponse(fail("content-type", "Send a 16 kHz WAV recording."));
    }
    const locator = request.headers.get("x-still-open-locator");
    const role = request.headers.get("x-still-open-role");
    if (!locator || locator.length > 120) return errorResponse(fail("invalid-request", "Missing roster identifier."));
    if (role !== "organizer" && role !== "volunteer") {
      return errorResponse(fail("invalid-role", "Invalid role."));
    }
    const token = getSessionToken(request);
    if (!token) return errorResponse(fail("session-missing", "Open this roster in the browser where you joined."));
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_SPEECH_BODY) {
      return errorResponse(fail("speech-too-long", "Keep each spoken question to 20 seconds or less."));
    }
    const audio = await request.arrayBuffer();
    if (audio.byteLength > MAX_SPEECH_BODY) {
      return errorResponse(fail("speech-too-long", "Keep each spoken question to 20 seconds or less."));
    }
    const valid = validateWav16k(audio);
    if (!valid.ok) return errorResponse(fail("speech-invalid", valid.message));
    const config = speechConfig();
    if (!config.enabled) {
      return errorResponse(fail("speech-disabled", "Voice transcription is not enabled. Type the question instead."));
    }
    const now = Date.now();
    const sessionDigest = await digest(token);
    const reserved = await ctx.runMutation(internal.decisions.reserveSpeech, {
      sessionDigest,
      locator,
      role,
      enabled: config.enabled,
      budgetMicroUsd: config.budgetMicroUsd,
      requestMicroUsd: config.requestMicroUsd,
      perMinute: 5,
      now,
    });
    if (!reserved.ok) return errorResponse(reserved.error);
    const result = await ctx.runAction(internal.speech.transcribe, {
      audio,
      seconds: valid.seconds,
    });
    if (!result.ok) return errorResponse(result.error);
    return json({ ok: true, transcript: result.transcript, seconds: valid.seconds });
  }),
});

http.route({
  path: "/api/session",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const token = getSessionToken(request);
    if (!token) return json({ hasSession: false });
    const now = Date.now();
    const hasSession = await ctx.runQuery(internal.decisions.sessionStatus, {
      tokenDigest: await digest(token),
      now,
    });
    return json({ hasSession });
  }),
});

http.route({
  path: "/api/rooms",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const mode = parsed.body.mode;
    if (mode !== "shared" && mode !== "practice") {
      return errorResponse(fail("invalid-mode", "Choose a shared or practice exercise.", "mode"));
    }
    const now = Date.now();
    const existing = getSessionToken(request);
    const token = existing ?? randomToken();
    const sessionDigest = await digest(token);
    const ensured = await ctx.runMutation(internal.decisions.ensureSession, {
      tokenDigest: sessionDigest,
      now,
      expiresAt: now + SESSION_LIFETIME_MS,
    });
    if (!ensured.ok) return errorResponse(ensured.error);
    const locator = randomToken(18);
    const changeKey = randomToken(24);
    const expiresAt = now + (mode === "shared" ? ROOM_LIFETIME_SHARED_MS : ROOM_LIFETIME_PRACTICE_MS);
    const created = await ctx.runMutation(internal.decisions.createRoom, {
      sessionDigest,
      locator,
      changeKey,
      mode,
      expiresAt,
      now,
    });
    if (!created.ok) return errorResponse(created.error);
    const viewResult = await ctx.runQuery(internal.decisions.view, {
      sessionDigest,
      locator,
      now,
    });
    if (!viewResult.ok) return errorResponse(viewResult.error);
    return json(
      { ok: true, locator, view: viewResult.view },
      200,
      existing ? undefined : { "set-cookie": setSessionCookie(request, token) },
    );
  }),
});

http.route({
  path: "/api/rooms/view",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const locator = stringField(parsed.body, "locator", 120);
    if (typeof locator !== "string") return errorResponse(locator as ApiError);
    const token = getSessionToken(request);
    if (!token) return errorResponse(fail("session-missing", "Open this roster in the browser where you joined."));
    const now = Date.now();
    const result = await ctx.runQuery(internal.decisions.view, {
      sessionDigest: await digest(token),
      locator,
      now,
    });
    if (!result.ok) return errorResponse(result.error);
    return json({ ok: true, view: result.view });
  }),
});

http.route({
  path: "/api/invites",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const locator = stringField(parsed.body, "locator", 120);
    if (typeof locator !== "string") return errorResponse(locator as ApiError);
    const token = getSessionToken(request);
    if (!token) return errorResponse(fail("session-missing", "Open this roster in the browser where you started it."));
    const now = Date.now();
    const inviteToken = randomToken(32);
    const expiresAt = now + INVITE_LIFETIME_MS;
    const result = await ctx.runMutation(internal.decisions.createInvite, {
      sessionDigest: await digest(token),
      locator,
      tokenDigest: await digest(inviteToken),
      expiresAt,
      now,
    });
    if (!result.ok) return errorResponse(result.error);
    return json({ ok: true, token: inviteToken, expiresAt });
  }),
});

http.route({
  path: "/api/invites/redeem",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const locator = stringField(parsed.body, "locator", 120);
    const inviteToken = stringField(parsed.body, "token", 160);
    if (typeof locator !== "string") return errorResponse(locator as ApiError);
    if (typeof inviteToken !== "string") return errorResponse(inviteToken as ApiError);
    const now = Date.now();
    const existing = getSessionToken(request);
    const token = existing ?? randomToken();
    const sessionDigest = await digest(token);
    const ensured = await ctx.runMutation(internal.decisions.ensureSession, {
      tokenDigest: sessionDigest,
      now,
      expiresAt: now + SESSION_LIFETIME_MS,
    });
    if (!ensured.ok) return errorResponse(ensured.error);
    const result = await ctx.runMutation(internal.decisions.redeemInvite, {
      sessionDigest,
      locator,
      tokenDigest: await digest(inviteToken),
      now,
    });
    if (!result.ok) return errorResponse(result.error);
    return json(
      { ok: true, role: result.role },
      200,
      existing ? undefined : { "set-cookie": setSessionCookie(request, token) },
    );
  }),
});

http.route({
  path: "/api/rooms/end",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const locator = stringField(parsed.body, "locator", 120);
    if (typeof locator !== "string") return errorResponse(locator as ApiError);
    const token = getSessionToken(request);
    if (!token) return errorResponse(fail("session-missing", "Open this roster in the browser where you joined."));
    const result = await ctx.runMutation(internal.decisions.endRoom, {
      sessionDigest: await digest(token),
      locator,
      now: Date.now(),
    });
    if (!result.ok) return errorResponse(result.error);
    return json({ ok: true });
  }),
});

http.route({
  path: "/api/commands",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!isTrustedWrite(request)) return errorResponse(fail("origin", "This request is not from Still Open."));
    if (!isJsonRequest(request)) return errorResponse(fail("content-type", "Send JSON."));
    const parsed = await readJson(request);
    if (!parsed.ok) return errorResponse(parsed.error);
    const body = parsed.body;
    const locator = stringField(body, "locator", 120);
    const type = stringField(body, "type", 32);
    const requestId = stringField(body, "requestId", 120);
    if (typeof locator !== "string") return errorResponse(locator as ApiError);
    if (typeof type !== "string") return errorResponse(type as ApiError);
    if (typeof requestId !== "string") return errorResponse(requestId as ApiError);
    const types = ["propose", "edit", "wait", "releaseWait", "defer", "reply", "review", "save", "withdraw"];
    if (!types.includes(type)) return errorResponse(fail("invalid-type", "That action is not available.", "type"));
    const token = getSessionToken(request);
    if (!token) return errorResponse(fail("session-missing", "Open this roster in the browser where you joined."));
    const optionalString = (key: string, max: number) => {
      const value = body[key];
      if (value === undefined) return undefined;
      if (typeof value !== "string" || value.length > max) return fail("invalid-request", `Invalid ${key}.`, key);
      return value;
    };
    const role = body.role;
    if (role !== undefined && role !== "organizer" && role !== "volunteer") {
      return errorResponse(fail("invalid-role", "Invalid role.", "role"));
    }
    const source = body.source;
    if (source !== undefined && source !== "typed" && source !== "speech" && source !== "edited_speech" && source !== "practice") {
      return errorResponse(fail("invalid-source", "Invalid source.", "source"));
    }
    const kind = body.kind;
    if (
      kind !== undefined &&
      kind !== "historical_yes" &&
      kind !== "current_yes" &&
      kind !== "decline" &&
      kind !== "correction"
    ) {
      return errorResponse(fail("invalid-kind", "Invalid reply kind.", "kind"));
    }
    const choice = body.choice;
    if (choice !== undefined && choice !== "current_yes" && choice !== "decline") {
      return errorResponse(fail("invalid-choice", "Invalid review choice.", "choice"));
    }
    const slot = body.slot;
    if (slot !== undefined && slot !== 0 && slot !== 1) {
      return errorResponse(fail("invalid-slot", "Invalid shift row.", "slot"));
    }
    const optional = {
      itemId: optionalString("itemId", 120),
      revisionId: optionalString("revisionId", 120),
      responseId: optionalString("responseId", 120),
      label: optionalString("label", 200),
      text: optionalString("text", 1000),
      message: optionalString("message", 1000),
    };
    for (const value of Object.values(optional)) {
      if (isApiError(value)) return errorResponse(value);
    }
    const result = await ctx.runAction(internal.commands.execute, {
      sessionDigest: await digest(token),
      locator,
      type: type as "propose" | "edit" | "wait" | "releaseWait" | "defer" | "reply" | "review" | "save" | "withdraw",
      requestId,
      ...(role ? { role: role as "organizer" | "volunteer" } : {}),
      ...(optional.itemId !== undefined ? { itemId: optional.itemId as string } : {}),
      ...(optional.revisionId !== undefined ? { revisionId: optional.revisionId as string } : {}),
      ...(optional.responseId !== undefined ? { responseId: optional.responseId as string } : {}),
      ...(optional.label !== undefined ? { label: optional.label as string } : {}),
      ...(optional.text !== undefined ? { text: optional.text as string } : {}),
      ...(optional.message !== undefined ? { message: optional.message as string } : {}),
      ...(source ? { source: source as "typed" | "speech" | "edited_speech" | "practice" } : {}),
      ...(kind ? { kind: kind as "historical_yes" | "current_yes" | "decline" | "correction" } : {}),
      ...(choice ? { choice: choice as "current_yes" | "decline" } : {}),
      ...(slot !== undefined ? { slot: slot as number } : {}),
      now: Date.now(),
    });
    if (!result.ok) return errorResponse(result.error);
    return json({ ok: true, view: result.view, ...(result.deduped ? { deduped: true } : {}) });
  }),
});

// Unknown API paths must fail as API responses, never receive the SPA index page.
for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const) {
  http.route({
    pathPrefix: "/api/",
    method,
    handler: httpAction(async () => {
      return json(
        { ok: false, error: fail("api-not-found", "That API route does not exist.") },
        404,
      );
    }),
  });
}

registerStaticRoutes(http, components.staticHosting);

export default http;
