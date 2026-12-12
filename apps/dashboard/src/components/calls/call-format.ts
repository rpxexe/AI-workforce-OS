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

/** 0.9 s, 1.4 s; whole seconds past 10 s. */
export const formatSeconds = (ms: number) => `${ms >= 10_000 ? Math.round(ms / 1000) : (ms / 1000).toFixed(1)} s`;

/** How a timeline event reads; null for the steps of every turn (the response-time tiles show those). */
export function eventLabel(e: { type: string; data: Record<string, unknown> | null }): string | null {
  const d = e.data ?? {};
  const quoted = (v: unknown) => (typeof v === "string" ? `"${v}"` : "");
  switch (e.type) {
    case "tts_first_audio":
      return typeof d.ms === "number" ? `Answer started after ${formatSeconds(d.ms)}` : null;
    case "barge_in":
      return "Caller talked over the employee";
    case "tool_call":
      return `Tool ${String(d.tool ?? "")}: ${String(d.status ?? "").toLowerCase()}`;
    case "transfer":
      return `Transferred to ${String(d.to ?? "a person")}`;
    case "silence":
      return d.ai ? "Caller went quiet: AI prompt" : "Caller went quiet: prompt";
    case "voicemail":
      return `Voicemail: ${String(d.action ?? "").replaceAll("_", " ")}`;
    case "screener":
      return "Call screener answered";
    case "filler":
      return `Filler ${quoted(d.text)}`;
    case "backchannel":
      return `Listening sound ${quoted(d.text)}`;
    case "dtmf":
      return d.direction === "out" ? `Employee pressed ${String(d.digits ?? "")}` : `Caller pressed ${String(d.digit ?? "")}`;
    case "language":
      return `Switched language to ${String(d.language ?? "")}`;
    case "noise":
      return typeof d.dbfs === "number" ? `Background noise ${d.dbfs} dB` : null;
    case "ignored_speech":
      return "Unclear speech ignored";
    default:
      return null;
  }
}
