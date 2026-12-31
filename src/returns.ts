export interface ReturnInfo {
  locator: string;
  expiresAt: number;
}

const KEY = "still-open:return";

export function getReturn(): ReturnInfo | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReturnInfo>;
    if (
      typeof parsed.locator !== "string" ||
      typeof parsed.expiresAt !== "number" ||
      Date.now() >= parsed.expiresAt
    ) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return { locator: parsed.locator, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function saveReturn(locator: string, expiresAt: number): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ locator, expiresAt }));
  } catch {
    // Return path is a convenience only; the original link still works in this browser.
  }
}

export function clearReturn(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Best-effort cleanup.
  }
}
