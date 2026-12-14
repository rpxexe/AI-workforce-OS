// Call lists: a sheet of leads an employee calls one by one (see docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md).
import { z } from "zod";
import { isWithinWorkingHours, workingHoursSchema, type WorkingHours } from "./employee.ts";
import { e164, type CallStatus } from "./voice.ts";

export const CALL_LIST_STATUSES = ["DRAFT", "RUNNING", "PAUSED", "COMPLETED", "CANCELED"] as const;
export type CallListStatus = (typeof CALL_LIST_STATUSES)[number];
export const CALL_ENTRY_STATUSES = ["PENDING", "SKIPPED", "CALLING", "REACHED", "MESSAGE_LEFT", "NOT_REACHED", "FAILED"] as const;
export type CallEntryStatus = (typeof CALL_ENTRY_STATUSES)[number];
export type SkipReason = "called_before" | "duplicate" | "invalid_number";
/** Why the last try did not connect, or why a reached row was put back. */
export type RetryReason = "voicemail" | "busy" | "no_answer" | "no_result" | "no_conversation" | "callback";

/**
 * A phone cell from a sheet as E.164, or null. Handles numbers Excel stored as numbers (also in scientific notation),
 * spaces and punctuation, a "00" international prefix, a leading trunk "0", and 10-digit local numbers (given the
 * default country code).
 */
export function normalizePhone(raw: string | number, defaultCountryCode: string): string | null {
  let text = typeof raw === "number" ? (Number.isFinite(raw) ? raw.toFixed(0) : "") : raw.trim().replace(/\.0+$/, "");
  const sci = /^\d(?:\.(\d+))?e\+?(\d+)$/i.exec(text);
  if (sci) {
    // Excel shortens big numbers in CSVs ("9.19877E+11"): if the mantissa lacks digits, the number is lost, not guessable.
    if ((sci[1]?.length ?? 0) < Number(sci[2])) return null;
    text = Number(text).toFixed(0);
  }
  text = text.replace(/[\s\-.()]/g, "");
  const code = defaultCountryCode.slice(1);
  let digits: string;
  if (text.startsWith("+")) digits = text.slice(1);
  else if (text.startsWith("00")) digits = text.slice(2);
  else if (text.length === 10) digits = `${code}${text}`;
  else if (text.length === 11 && text.startsWith("0")) digits = `${code}${text.slice(1)}`;
  // Without + or 00, only the default country code is trusted: a wrong-length number would dial someone else.
  else if (text.length === code.length + 10 && text.startsWith(code)) digits = text;
  else return null;
  const phone = `+${digits}`;
  return e164.safeParse(phone).success ? phone : null;
}

// Sheets hold long cells: clip them rather than refuse the whole list.
const clip = (max: number) => z.string().transform((v) => v.trim().slice(0, max));
const cell = clip(200).optional();
/** A sheet column's key as the call context names it: "Car model" becomes car_model. */
export const DATA_KEY = /^[a-z][a-z0-9_]{0,39}$/;
export const MAX_DATA_KEYS = 7;
export const dataKeyOf = (header: string) =>
  header
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40);
/** The sheet's other columns (call context): name, location and budget have their own fields. */
export const rowData = z
  .record(z.string().regex(DATA_KEY, "Column keys are lowercase letters, digits and _"), clip(200))
  .refine((d) => Object.keys(d).length <= MAX_DATA_KEYS, `At most ${MAX_DATA_KEYS} extra columns`)
  .refine((d) => !["customer_name", "location", "budget"].some((k) => k in d), "customer_name, location and budget have their own columns")
  .optional();
export const callListRowSchema = z.object({ row: z.number().int().min(1), phone: clip(40), name: cell, location: cell, budget: cell, data: rowData });
export type CallListRow = z.infer<typeof callListRowSchema>;

const skipDays = z.number().int().min(1).max(365);
export const createCallListSchema = z.object({
  name: z.string().trim().min(1).max(120),
  employeeId: z.string().min(1),
  /** Calls rotate over these numbers of the employee; defaults to all of them when the list starts. */
  phoneNumberIds: z.array(z.string().min(1)).min(1).max(20).optional(),
  /** Tries per lead; a lead not reached is tried again `retryAfterMinutes` later until this many tries. */
  maxAttempts: z.number().int().min(1).max(10).default(1),
  retryAfterMinutes: z.number().int().min(5).max(1440).default(60),
  /** Own calling window; null follows the employee's working hours. */
  window: workingHoursSchema
    .refine((w) => w.days.some((d) => d.enabled), { path: ["days"], message: "Turn on at least one day, or the list never calls" })
    .nullable()
    .default(null),
  defaultCountryCode: z.string().regex(/^\+[1-9]\d{0,3}$/).default("+91"),
  maxConcurrent: z.number().int().min(1).max(5).default(1),
  /** Skip numbers answered within this many days; null calls everyone. */
  skipCalledWithinDays: skipDays.nullable().default(30),
  /** Waits before try 2, 3, ... in minutes; the last repeats. Empty: `retryAfterMinutes` every time. */
  retryMinutes: z.array(z.number().int().min(5).max(10080)).max(9).default([]),
  retryNoConversation: z.boolean().default(false),
  bestTimeRetry: z.boolean().default(false),
  rescheduleCallbacks: z.boolean().default(true),
  dailyCapPerNumber: z.number().int().min(1).max(10_000).nullable().default(null),
  maxInFlight: z.number().int().min(1).max(100).nullable().default(null),
  budgetUsd: z.number().min(0.01).max(1_000_000).nullable().default(null),
  rows: z.array(callListRowSchema).min(1).max(5000),
});
export type CreateCallList = z.infer<typeof createCallListSchema>;

/** Settings a list keeps changing while it runs. */
export const updateCallListSchema = z.object({ budgetUsd: z.number().min(0.01).max(1_000_000).nullable().optional() });

/** Contacts added to an existing list (dynamic campaigns); row numbers continue after the list's last. */
export const addCallListRowsSchema = z.object({ rows: z.array(callListRowSchema.omit({ row: true })).min(1).max(500) });
export type AddCallListRows = z.infer<typeof addCallListRowsSchema>;
export type AddCallListRowsResult = { added: number; skipped: number; entries: { id: string; row: number; phone: string; status: CallEntryStatus; skipReason: SkipReason | null }[] };

export const estimateCallListSchema = z.object({ calls: z.number().int().min(0).max(100_000), maxAttempts: z.number().int().min(1).max(10).default(1) });
/** usd is null when no call price is configured. */
export type CallListEstimate = { usdPerMinute: number | null; minutesPerCall: number; usd: number | null };

/** Minutes to wait before the next try, after `attempts` tries. */
export function retryDelay(list: { retryMinutes: number[]; retryAfterMinutes: number }, attempts: number): number {
  if (list.retryMinutes.length === 0) return list.retryAfterMinutes;
  return list.retryMinutes[Math.min(attempts, list.retryMinutes.length) - 1] ?? list.retryAfterMinutes;
}

/** Connect counts per ISO weekday (1 = Monday) and hour, in the calling window's time zone. */
export type ConnectCell = { weekday: number; hour: number; calls: number; connected: number };

/**
 * The best time to try again: the hour (from `earliest`, then each full hour of the next 24) inside the window with the
 * highest connect rate. Cells with fewer than `minCalls` calls count as the overall rate; ties go to the earliest.
 */
export function bestRetryAt(earliest: Date, cells: ConnectCell[], hours: WorkingHours, minCalls = 3): Date {
  const total = cells.reduce((a, c) => ({ calls: a.calls + c.calls, connected: a.connected + c.connected }), { calls: 0, connected: 0 });
  if (total.calls === 0) return earliest;
  const overall = total.connected / total.calls;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: hours.timezone, weekday: "short", hour: "numeric", hourCycle: "h23" });
  const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const rateAt = (at: Date) => {
    const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
    const cell = cells.find((c) => c.weekday === WEEKDAY[p.weekday!] && c.hour === Number(p.hour));
    return cell && cell.calls >= minCalls ? cell.connected / cell.calls : overall;
  };
  const firstHour = Math.ceil(earliest.getTime() / 3_600_000) * 3_600_000;
  const candidates = [earliest, ...Array.from({ length: 24 }, (_, i) => new Date(firstHour + i * 3_600_000))].filter((at) => isWithinWorkingHours(hours, at));
  let best: { at: Date; rate: number } | null = null;
  for (const at of candidates) {
    const rate = rateAt(at);
    if (!best || rate > best.rate) best = { at, rate };
  }
  return best?.at ?? earliest;
}

export const previewCallListSchema = z.object({ phones: z.array(z.string().max(40)).max(5000), skipCalledWithinDays: skipDays.default(30) });
export type CallListPreview = { phone: string; lastCall: { id: string; createdAt: string; status: CallStatus } | null }[];

export type CallListSummary = {
  id: string;
  name: string;
  employeeId: string;
  employeeName: string;
  phoneNumberIds: string[];
  maxAttempts: number;
  retryAfterMinutes: number;
  window: WorkingHours | null;
  status: CallListStatus;
  /** Why the list paused itself (plan limit, unpublished employee, …); null when paused by a person or running. */
  pauseReason: string | null;
  maxConcurrent: number;
  skipCalledWithinDays: number | null;
  retryMinutes: number[];
  retryNoConversation: boolean;
  bestTimeRetry: boolean;
  rescheduleCallbacks: boolean;
  dailyCapPerNumber: number | null;
  maxInFlight: number | null;
  budgetUsd: number | null;
  /** What the list's calls cost so far (billed minutes x price); null when no call price is configured. */
  spentUsd: number | null;
  counts: Record<CallEntryStatus, number>;
  total: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
};

export type CallListEntryInfo = {
  id: string;
  row: number;
  phone: string;
  name: string | null;
  location: string | null;
  budget: string | null;
  data: Record<string, string> | null;
  status: CallEntryStatus;
  skipReason: SkipReason | null;
  previousCall: { id: string; createdAt: string } | null;
  callId: string | null;
  error: string | null;
  attempts: number;
  retryAt: string | null;
  /** Why the last try did not connect. */
  reason: string | null;
};

export type CallListDetail = CallListSummary & { waitingForHours: boolean; entries: CallListEntryInfo[] };
