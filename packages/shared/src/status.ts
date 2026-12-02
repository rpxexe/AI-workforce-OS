// Phase 20: the public status page. Components, states and the rules that turn checks and incidents into them.

export const COMPONENT_IDS = ["api", "database", "redis", "jobs", "ai", "voice", "whatsapp", "webchat", "email"] as const;
export type ComponentId = (typeof COMPONENT_IDS)[number];

export const STATUS_COMPONENTS: readonly { id: ComponentId; name: string; group: "Platform" | "Channels" | "AI" }[] = [
  { id: "api", name: "API", group: "Platform" },
  { id: "database", name: "Database", group: "Platform" },
  { id: "redis", name: "Realtime and rate limits", group: "Platform" },
  { id: "jobs", name: "Background jobs", group: "Platform" },
  { id: "ai", name: "AI models", group: "AI" },
  { id: "voice", name: "Voice calls", group: "Channels" },
  { id: "whatsapp", name: "WhatsApp", group: "Channels" },
  { id: "webchat", name: "Web chat", group: "Channels" },
  { id: "email", name: "Email", group: "Channels" },
];

export const INCIDENT_IMPACTS = ["degraded", "partial_outage", "major_outage", "maintenance"] as const;
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];
export const INCIDENT_STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export type ComponentState = "operational" | IncidentImpact | "unknown";
export type DayLevel = "none" | "success" | "warning" | "destructive";

export const STATE_LABEL: Record<ComponentState, string> = {
  operational: "All systems normal",
  degraded: "Degraded performance",
  partial_outage: "Partial outage",
  major_outage: "Major outage",
  maintenance: "Under maintenance",
  unknown: "Status unavailable",
};

const SEVERITY: Record<Exclude<ComponentState, "unknown">, number> = {
  operational: 0,
  maintenance: 1,
  degraded: 2,
  partial_outage: 3,
  major_outage: 4,
};

/** Checks older than this no longer count: the component shows "unknown", never a stale "operational". */
export const STALE_MS = 5 * 60_000;

/** An open incident's impact wins; otherwise the newest 3 checks: all OK operational, all failed major outage, else degraded. */
export function componentState(lastChecks: { ok: boolean; checkedAt: Date }[], openImpact: IncidentImpact | null, now: Date): ComponentState {
  if (openImpact) return openImpact;
  const recent = [...lastChecks].sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime()).slice(0, 3);
  if (!recent.length || now.getTime() - recent[0]!.checkedAt.getTime() > STALE_MS) return "unknown";
  const failed = recent.filter((c) => !c.ok).length;
  return failed === 0 ? "operational" : failed === recent.length ? "major_outage" : "degraded";
}

/** The worst state; "unknown" counts only when nothing is known. */
export function overallState(states: ComponentState[]): ComponentState {
  const known = states.filter((s): s is Exclude<ComponentState, "unknown"> => s !== "unknown");
  if (!known.length) return "unknown";
  return known.reduce((worst, s) => (SEVERITY[s] > SEVERITY[worst] ? s : worst));
}

/** Colour of one day's bar: no checks is "none"; then uptime ≥ 99.9% / ≥ 99%; a major incident that day is at least destructive. */
export function dayLevel(day: { checks: number; failures: number } | null, majorIncident: boolean): DayLevel {
  if (!day || day.checks === 0) return "none";
  if (majorIncident) return "destructive";
  const uptime = (day.checks - day.failures) / day.checks;
  return uptime >= 0.999 ? "success" : uptime >= 0.99 ? "warning" : "destructive";
}

export type StatusSummary = { status: ComponentState; updatedAt: string };

export type StatusIncident = {
  id: string;
  title: string;
  impact: IncidentImpact;
  status: IncidentStatus;
  components: ComponentId[];
  startedAt: string;
  resolvedAt: string | null;
  updates: { status: IncidentStatus; body: string; createdAt: string }[];
};

export type StatusPage = {
  status: ComponentState;
  updatedAt: string;
  components: {
    id: ComponentId;
    name: string;
    group: "Platform" | "Channels" | "AI";
    state: ComponentState;
    /** Mean uptime over the days that have data, 0..1; null with no data at all. */
    uptime90: number | null;
    days: { day: string; uptime: number | null; level: DayLevel; incidents: string[] }[];
  }[];
  active: StatusIncident[];
  past: StatusIncident[];
};
