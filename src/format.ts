export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

export function expiryLabel(expiresAt: number, now = Date.now()): string {
  const remaining = expiresAt - now;
  if (remaining <= 0) return "Expired";
  const hours = Math.ceil(remaining / (60 * 60 * 1000));
  if (hours >= 24) {
    const days = Math.ceil(hours / 24);
    return `${days} ${days === 1 ? "day" : "days"} left`;
  }
  return `${hours} ${hours === 1 ? "hour" : "hours"} left`;
}

export function responseLabel(kind: string): string {
  if (kind === "historical_yes") return "Earlier yes";
  if (kind === "current_yes") return "Yes";
  if (kind === "correction") return "Correction · shift left open";
  return "Can’t cover";
}

export function sourceLabel(source: string): string {
  if (source === "speech") return "Checked speech";
  if (source === "edited_speech") return "Edited speech";
  if (source === "practice") return "Practice";
  return "Typed";
}
