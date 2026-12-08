// The public Book a demo form (/demo): what a visitor sends, the slots they pick from, and what platform admins see.
import { z } from "zod";

export const DEMO_TEAM_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"] as const;
export type DemoTeamSize = (typeof DEMO_TEAM_SIZES)[number];
export const DEMO_SLOT_MINUTES = 30;

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// Personal mailbox providers: refused when work emails are required (DEMO_REQUIRE_WORK_EMAIL), allowed otherwise.
export const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "yahoo.co.uk", "ymail.com", "rocketmail.com",
  "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com", "gmx.com", "gmx.net", "mail.com", "yandex.com", "yandex.ru", "zoho.com",
  "rediffmail.com", "qq.com", "163.com",
]);
const emailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** Letters (any script), with spaces, dots, apostrophes and hyphens between them: "Anne-Marie O'Neil", "डॉ. शर्मा". */
const NAME = /^\p{L}[\p{L}\p{M} .'’-]*$/u;
/** Digits with the usual separators, optionally starting with +. */
const PHONE = /^\+?[\d\s().-]+$/;
const digits = (s: string) => s.replace(/\D/g, "").length;
const optional = (schema: z.ZodType<string>) => z.union([z.literal(""), schema]).optional();

/** The Book a demo form. `workEmailOnly` refuses personal mailboxes (Gmail, Yahoo…); the API says which applies in GET /demo/slots. */
export const demoRequestSchemaFor = ({ workEmailOnly }: { workEmailOnly: boolean }) =>
  z.object({
    name: z
      .string()
      .trim()
      .min(2, "Enter your full name")
      .max(120, "Use at most 120 characters")
      .regex(NAME, "Use letters only, with spaces, dots, apostrophes or hyphens"),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Enter your email")
      .max(200, "Use at most 200 characters")
      .pipe(z.email(workEmailOnly ? "Enter a valid work email" : "Enter a valid email, such as name@company.com"))
      .refine((e) => !workEmailOnly || !FREE_EMAIL_DOMAINS.has(emailDomain(e)), "Use your work email, not a personal one such as Gmail or Yahoo"),
    company: z
      .string()
      .trim()
      .min(2, "Enter your company name")
      .max(160, "Use at most 160 characters")
      .regex(/[\p{L}\d]/u, "Enter your company name"),
    phone: optional(
      z
        .string()
        .trim()
        .max(25, "Use at most 25 characters")
        .regex(PHONE, { error: "Use digits only, with an optional + and spaces, e.g. +91 98765 43210", abort: true })
        .refine((p) => digits(p) >= 7 && digits(p) <= 15, "Enter 7 to 15 digits, including the country code"),
    ),
    teamSize: z.enum(DEMO_TEAM_SIZES, "Pick your team size"),
    useCase: optional(z.string().trim().max(1000, "Use at most 1,000 characters")),
    /** The slot's start, one of GET /demo/slots. */
    startsAt: z.iso.datetime("Pick a time"),
    /** The visitor's time zone, so their confirmation shows their own time. */
    timezone: z.string().max(64).refine(isTimeZone, "Unknown time zone"),
    /** Honeypot: hidden from people, filled by bots. */
    website: z.string().max(500).optional(),
  });
/** Without the work-email rule (what the form checks before the API answered, and what tests use). */
export const demoRequestSchema = demoRequestSchemaFor({ workEmailOnly: false });
export type DemoRequestInput = z.input<typeof demoRequestSchema>;
export const DEMO_USE_CASE_MAX = 1000;

/** Free slot starts (ISO) for the coming two weeks, and the zone the team's hours are set in. */
export type DemoSlots = { timezone: string; slots: string[]; workEmailOnly: boolean };

export type DemoRequest = {
  id: string;
  name: string;
  email: string;
  company: string;
  phone: string | null;
  teamSize: string;
  useCase: string | null;
  startsAt: string;
  timezone: string;
  /** The Google Meet link and the event on the team calendar; null when Google Calendar is not connected or failed. */
  meetingUrl: string | null;
  calendarUrl: string | null;
  createdAt: string;
};

/** What POST /demo/requests answers. */
export type DemoBooked = { startsAt: string; meetingUrl: string | null };
