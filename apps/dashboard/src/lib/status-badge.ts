import { STATE_LABEL, type ComponentState, type StatusSummary } from "@workforce/shared";

export type Tone = "success" | "warning" | "destructive" | "muted";

/** Status colours carry meaning only here: the badge and the status page. */
export const TONE_DOT: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  muted: "bg-muted-foreground",
};

export function stateTone(state: ComponentState): Tone {
  if (state === "operational") return "success";
  if (state === "degraded" || state === "maintenance") return "warning";
  if (state === "partial_outage" || state === "major_outage") return "destructive";
  return "muted";
}

/** The footer badge: a fetch that failed (API down, network) reads "Status unavailable", never a stale green. */
export function badgeView(result: StatusSummary | "error" | "loading"): { label: string; tone: Tone } {
  if (result === "loading") return { label: "Checking status", tone: "muted" };
  if (result === "error") return { label: STATE_LABEL.unknown, tone: "muted" };
  return { label: STATE_LABEL[result.status], tone: stateTone(result.status) };
}
