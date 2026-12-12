// Phase D: the Calls tab of Analytics (GET /workspaces/:workspaceId/calls/analytics).
import { z } from "zod";
import type { LeadStatus } from "./post-call.ts";

export const callAnalyticsQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  /** The viewer's IANA time zone, for the best-time heatmap (hours as they read them). */
  tz: z
    .string()
    .max(64)
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone")
    .default("UTC"),
});

/** Calls in a period. Connected: answered by a person (an answering machine does not count). */
export type CallTotals = {
  calls: number;
  outbound: number;
  /** Calls a person answered (either direction). */
  connected: number;
  /** Outbound calls a person answered. */
  outboundConnected: number;
  /** Talked at all (not a wrong number, voicemail or silence): a lead status other than no_conversation. */
  conversations: number;
  interested: number;
  callback: number;
  /** Average talk time of connected calls, seconds; null with none. */
  avgTalkSec: number | null;
};

export type LatencyPercentiles = { p50Ms: number | null; p95Ms: number | null };

export type CallAnalytics = {
  days: number;
  now: CallTotals;
  /** The same length of time just before, to show the change. */
  before: CallTotals;
  leadStatuses: { status: LeadStatus; count: number }[];
  /** Outbound calls by when they were placed (the viewer's time zone): weekday 1 (Monday) to 7, hour 0 to 23. */
  heatmap: { weekday: number; hour: number; calls: number; connected: number }[];
  byEmployee: ({ employeeId: string; name: string; calls: number; connected: number; interested: number } & LatencyPercentiles)[];
  /** By telephony provider (twilio, plivo, web...). */
  byProvider: ({ provider: string; calls: number } & LatencyPercentiles)[];
  /** Time to answer per week (the Monday it starts), from every reply on every call. */
  latencyWeekly: ({ week: string } & LatencyPercentiles)[];
  /** What the phone lines cost in the period (platform lines; your own lines are 0); null before any call is priced. */
  lineSpendUsd: number | null;
};

/** Phase D: what a call alert watches. */
export const ALERT_METRICS = ["slow_answers", "connect_rate", "failed_calls", "low_quality"] as const;
export type AlertMetric = (typeof ALERT_METRICS)[number];
export const ALERT_CHANNELS = ["email", "slack", "webhook"] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];

/** How each metric reads, its threshold's unit, and the fewest samples in the window before it can fire. */
export const ALERT_METRIC_INFO: Record<AlertMetric, { label: string; when: string; unit: string; minSamples: number; max: number }> = {
  slow_answers: { label: "Slow answers", when: "the slowest 5% of answers take longer than", unit: "seconds", minSamples: 5, max: 60 },
  connect_rate: { label: "Connect rate drop", when: "fewer outbound calls reach a person than", unit: "%", minSamples: 10, max: 100 },
  failed_calls: { label: "Failed calls", when: "at least this many calls fail:", unit: "calls", minSamples: 1, max: 10_000 },
  low_quality: { label: "Low quality score", when: "the average quality score is below", unit: "points", minSamples: 3, max: 100 },
};

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
export const callAlertSchema = z
  .object({
    metric: z.enum(ALERT_METRICS),
    threshold: z.number().min(0),
    /** Minutes looked back at each check, and the quiet time after an alert goes out. */
    windowMin: z.number().int().min(15).max(1440).default(60),
    channel: z.enum(ALERT_CHANNELS),
    /** Email: addresses separated by commas. Slack: an incoming webhook URL. Webhook: an https URL. */
    target: z.string().trim().min(1).max(500),
  })
  .superRefine((a, ctx) => {
    if (a.threshold > ALERT_METRIC_INFO[a.metric].max) ctx.addIssue({ code: "custom", path: ["threshold"], message: `At most ${ALERT_METRIC_INFO[a.metric].max}` });
    const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["target"], message });
    if (a.channel === "email") {
      const to = a.target.split(",").map((t) => t.trim());
      if (to.length > 5 || !to.every((t) => EMAIL.test(t))) bad("Up to 5 email addresses, separated by commas");
    } else if (a.channel === "slack" && !a.target.startsWith("https://hooks.slack.com/")) bad("A Slack incoming webhook URL (https://hooks.slack.com/...)");
    else if (a.channel === "webhook" && !/^https:\/\/[^\s]+$/.test(a.target)) bad("An https URL");
  });
export type CallAlertInput = z.infer<typeof callAlertSchema>;

export type CallAlert = Omit<CallAlertInput, "target"> & {
  id: string;
  /** Email addresses, or the URL's host and the end of its path (the URL itself is kept encrypted). */
  target: string;
  enabled: boolean;
  lastFiredAt: string | null;
  /** The value that fired it last. */
  lastValue: number | null;
  createdAt: string;
  /** Webhook alerts: the signing secret, returned once when the alert is created. */
  secret?: string;
};

/** Phase D: grading a recording made outside the platform with the workspace's evaluators. */
export const CALL_AUDIT_STATUSES = ["pending", "transcribing", "grading", "done", "failed"] as const;
export type CallAuditStatus = (typeof CALL_AUDIT_STATUSES)[number];
/** Largest uploaded recording (base64 in the request body). */
export const CALL_AUDIT_MAX_BYTES = 10 * 1024 * 1024;

export const callAuditSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    /** The employee whose instructions and goals the call is graded against. */
    employeeId: z.string().min(1),
    language: z.string().min(2).max(10).default("en"),
    /** Either a file (base64) with its type, or an https link to one. */
    audioBase64: z.string().max(Math.ceil((CALL_AUDIT_MAX_BYTES * 4) / 3) + 4).optional(),
    mimeType: z.string().max(100).optional(),
    url: z.url({ protocol: /^https$/ }).max(2000).optional(),
  })
  .refine((a) => (a.audioBase64 === undefined) !== (a.url === undefined), { message: "Send a file or a link, not both", path: ["url"] });
export type CallAuditInput = z.infer<typeof callAuditSchema>;

export type CallAudit = {
  id: string;
  name: string;
  employeeId: string;
  employeeName: string;
  source: "upload" | "url";
  status: CallAuditStatus;
  error: string | null;
  /** The graded conversation (channel "evaluation"), once the speakers are split. */
  conversationId: string | null;
  /** The quality score, once the evaluators finish (0-100). */
  score: number | null;
  passed: boolean | null;
  createdAt: string;
};
