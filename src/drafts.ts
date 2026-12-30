export interface DraftScope {
  locator: string;
  itemId: string;
  revisionId: string;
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
    return store.getItem(storageKey(scope)) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(scope: DraftScope, value: string): boolean {
  const store = storage();
  if (!store) return false;
  try {
    if (value) store.setItem(storageKey(scope), value);
    else store.removeItem(storageKey(scope));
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
}
