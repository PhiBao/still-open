import type {
  ApiError,
  ApiResult,
  CommandRequest,
  CommandResponse,
  InviteResult,
  RoomMode,
  RoomView,
  SessionResponse,
  StartRoomResponse,
} from "../shared/types";

const CLIENT_HEADER = "x-still-open-client";

function networkError(): ApiError {
  return {
    code: "network",
    message: "We could not reach the roster. Check your connection and try again.",
  };
}

async function request<T>(
  path: string,
  init: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, error: networkError() };
    }
    if (payload && typeof payload === "object" && "ok" in payload) {
      return payload as ApiResult<T>;
    }
    return { ok: false, error: networkError() };
  } catch {
    return { ok: false, error: networkError() };
  }
}

function post<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  return request<T>(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_HEADER]: "web",
    },
    body: JSON.stringify(body),
  });
}

export function getSession(): Promise<ApiResult<SessionResponse>> {
  return request<SessionResponse>("/api/session", { method: "GET" });
}

export function startRoom(mode: RoomMode): Promise<ApiResult<StartRoomResponse>> {
  return post<StartRoomResponse>("/api/rooms", { mode });
}

export function getRoomView(locator: string): Promise<ApiResult<{ view: RoomView }>> {
  return post<{ view: RoomView }>("/api/rooms/view", { locator });
}

export function createInvite(locator: string): Promise<ApiResult<InviteResult>> {
  return post<InviteResult>("/api/invites", { locator });
}

export function redeemInvite(
  locator: string,
  token: string,
): Promise<ApiResult<{ role: "volunteer" }>> {
  return post<{ role: "volunteer" }>("/api/invites/redeem", { locator, token });
}

export function endRoom(locator: string): Promise<ApiResult<Record<string, never>>> {
  return post<Record<string, never>>("/api/rooms/end", { locator });
}

export function sendCommand(
  locator: string,
  command: Omit<CommandRequest, "locator" | "requestId">,
  requestId = newRequestId(),
): Promise<ApiResult<CommandResponse>> {
  return post<CommandResponse>("/api/commands", {
    locator,
    requestId,
    ...command,
  });
}

export function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const values = new Uint8Array(16);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16).padStart(2, "0")).join("");
}
