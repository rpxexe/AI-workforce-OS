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
