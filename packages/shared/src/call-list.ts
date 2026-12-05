// Call lists: a sheet of leads an employee calls one by one (see docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md).
import { z } from "zod";
import { e164, type CallStatus } from "./voice.ts";

export const CALL_LIST_STATUSES = ["DRAFT", "RUNNING", "PAUSED", "COMPLETED", "CANCELED"] as const;
export type CallListStatus = (typeof CALL_LIST_STATUSES)[number];
export const CALL_ENTRY_STATUSES = ["PENDING", "SKIPPED", "CALLING", "REACHED", "NOT_REACHED", "FAILED"] as const;
export type CallEntryStatus = (typeof CALL_ENTRY_STATUSES)[number];
export type SkipReason = "called_before" | "duplicate" | "invalid_number";

/**
 * A phone cell from a sheet as E.164, or null. Handles numbers Excel stored as numbers (also in scientific notation),
 * spaces and punctuation, a "00" international prefix, a leading trunk "0", and 10-digit local numbers (given the
 * default country code).
 */
export function normalizePhone(raw: string | number, defaultCountryCode: string): string | null {
  let text = typeof raw === "number" ? (Number.isFinite(raw) ? raw.toFixed(0) : "") : raw.trim();
  if (/^\d(\.\d+)?e\+?\d+$/i.test(text)) text = Number(text).toFixed(0);
  text = text.replace(/[\s\-.() ]/g, "");
  let digits: string;
  if (text.startsWith("+")) digits = text.slice(1);
  else if (text.startsWith("00")) digits = text.slice(2);
  else {
    const local = text.length === 11 && text.startsWith("0") ? text.slice(1) : text;
    digits = local.length === 10 ? `${defaultCountryCode.slice(1)}${local}` : local;
  }
  const phone = `+${digits}`;
  return e164.safeParse(phone).success ? phone : null;
}

const cell = z.string().trim().max(200).optional();
export const callListRowSchema = z.object({ row: z.number().int().min(1), phone: z.string().max(40), name: cell, location: cell, budget: cell });
export type CallListRow = z.infer<typeof callListRowSchema>;

const skipDays = z.number().int().min(1).max(365);
export const createCallListSchema = z.object({
  name: z.string().trim().min(1).max(120),
  employeeId: z.string().min(1),
  /** One of the employee's numbers; defaults to its first when the list starts. */
  phoneNumberId: z.string().min(1).optional(),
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
  phoneNumberId: string | null;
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
};

export type CallListDetail = CallListSummary & { waitingForHours: boolean; entries: CallListEntryInfo[] };
