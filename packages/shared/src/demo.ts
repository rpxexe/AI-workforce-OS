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

export const demoRequestSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(120),
  email: z.email("Enter a valid work email").trim().max(200),
  company: z.string().trim().min(1, "Enter your company").max(160),
  phone: z.string().trim().max(40).optional(),
  teamSize: z.enum(DEMO_TEAM_SIZES),
  useCase: z.string().trim().max(2000).optional(),
  /** The slot's start, one of GET /demo/slots. */
  startsAt: z.iso.datetime(),
  /** The visitor's time zone, so their confirmation shows their own time. */
  timezone: z.string().max(64).refine(isTimeZone, "Unknown time zone"),
  /** Honeypot: hidden from people, filled by bots. */
  website: z.string().max(500).optional(),
});
export type DemoRequestInput = z.input<typeof demoRequestSchema>;

/** Free slot starts (ISO) for the coming two weeks, and the zone the team's hours are set in. */
export type DemoSlots = { timezone: string; slots: string[] };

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
  createdAt: string;
};
