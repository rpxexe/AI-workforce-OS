// Call lists: a sheet of leads an employee calls one by one (see docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md).
import { z } from "zod";
import { workingHoursSchema, type WorkingHours } from "./employee.ts";
import { e164, type CallStatus } from "./voice.ts";

export const CALL_LIST_STATUSES = ["DRAFT", "RUNNING", "PAUSED", "COMPLETED", "CANCELED"] as const;
export type CallListStatus = (typeof CALL_LIST_STATUSES)[number];
export const CALL_ENTRY_STATUSES = ["PENDING", "SKIPPED", "CALLING", "REACHED", "MESSAGE_LEFT", "NOT_REACHED", "FAILED"] as const;
export type CallEntryStatus = (typeof CALL_ENTRY_STATUSES)[number];
export type SkipReason = "called_before" | "duplicate" | "invalid_number";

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
export const callListRowSchema = z.object({ row: z.number().int().min(1), phone: clip(40), name: cell, location: cell, budget: cell });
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
  rows: z.array(callListRowSchema).min(1).max(5000),
});
export type CreateCallList = z.infer<typeof createCallListSchema>;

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
