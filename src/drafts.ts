export interface DraftScope {
  locator: string;
  itemId: string;
  revisionId: string;
  expiresAt?: number;
}

function storageKey(scope: DraftScope): string {
  return `still-open:draft:${scope.locator}:${scope.itemId}:${scope.revisionId}`;
}

function storage(): Storage | null {
  try {
    const candidate = window.localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export function readDraft(scope: DraftScope): string {
  const store = storage();
  if (!store) return "";
  try {
    const raw = store.getItem(storageKey(scope));
    if (!raw) return "";
    let text = raw;
    let expiresAt = scope.expiresAt;
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as { text?: unknown; expiresAt?: unknown };
      if (typeof parsed.text !== "string") return "";
      text = parsed.text;
      if (typeof parsed.expiresAt === "number") expiresAt = parsed.expiresAt;
    }
    if (expiresAt !== undefined && Date.now() >= expiresAt) {
      store.removeItem(storageKey(scope));
      return "";
    }
    return text;
  } catch {
    return "";
  }
}

export function writeDraft(scope: DraftScope, value: string): boolean {
  const store = storage();
  if (!store) return false;
  try {
    if (value) {
      store.setItem(
        storageKey(scope),
        JSON.stringify({ text: value, expiresAt: scope.expiresAt ?? null }),
      );
    } else {
      store.removeItem(storageKey(scope));
    }
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(scope: DraftScope): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(storageKey(scope));
  } catch {
    // Local storage may be unavailable in a private browser; memory remains usable.
  }
}

export function clearRoomDrafts(locator: string): void {
  const store = storage();
  if (!store) return;
  try {
    const prefix = `still-open:draft:${locator}:`;
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // Best-effort cleanup only.
  }
  try {
    const ackPrefix = `still-open:ack:${locator}:`;
    const ackKeys: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key && key.startsWith(ackPrefix)) ackKeys.push(key);
    }
    for (const key of ackKeys) window.sessionStorage.removeItem(key);
  } catch {
    // Best-effort cleanup only.
  }
}
