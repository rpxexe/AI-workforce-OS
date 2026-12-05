// How calls read in the dashboard: status tone and words, durations.
import type { CallStatus } from "@workforce/shared";
import type { Tone } from "../../lib/status-badge.ts";

/** Answered and done: success; nobody talked: warning; the call broke: destructive; still going: muted. */
export function callTone(status: CallStatus): Tone {
  if (status === "COMPLETED") return "success";
  if (status === "FAILED") return "destructive";
  if (status === "NO_ANSWER" || status === "BUSY" || status === "CANCELED") return "warning";
  return "muted";
}

export const statusLabel = (status: string) => {
  const words = status.replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** 2:23, or 1:02:05 past an hour; a dash when unknown. */
export function formatDuration(sec: number | null): string {
  if (sec === null) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
