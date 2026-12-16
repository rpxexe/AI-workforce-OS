// Phase G2: the health of a calling number, team members' phones, and consent for India's 140 series.
import { z } from "zod";
import { e164 } from "./voice.ts";

export const NUMBER_HEALTH_DAYS = 30;
/** Fewer calls than this say nothing about a number. */
export const NUMBER_HEALTH_MIN_CALLS = 20;
export const NUMBER_HEALTH_LEVELS = ["unknown", "good", "watch", "poor"] as const;
export type NumberHealthLevel = (typeof NUMBER_HEALTH_LEVELS)[number];
/** `answerRate` is a whole percentage; null until there are enough calls. */
export type NumberHealth = { calls: number; answerRate: number | null; level: NumberHealthLevel };

export function numberHealth(calls: number, answered: number): NumberHealth {
  if (calls < NUMBER_HEALTH_MIN_CALLS) return { calls, answerRate: null, level: "unknown" };
  const answerRate = Math.round((answered / calls) * 100);
  return { calls, answerRate, level: answerRate >= 30 ? "good" : answerRate >= 15 ? "watch" : "poor" };
}

/** India's 140 series is for promotional calls, which need the person's consent. */
export const isPromotionalNumber = (number: string) => /^\+91140\d{7}$/.test(number);
export const addCallConsentsSchema = z.object({
  phones: z.array(e164).min(1).max(5000),
  /** How consent was given, e.g. "Website form, March 2026". */
  source: z.string().trim().min(3).max(200),
});
export type AddCallConsents = z.infer<typeof addCallConsentsSchema>;
export type CallConsentInfo = { phone: string; source: string; createdAt: string; revokedAt: string | null };

/** null removes the phone. */
export const memberPhoneSchema = z.object({ phone: e164.nullable() });
export type MemberPhoneInfo = { userId: string; phone: string };
