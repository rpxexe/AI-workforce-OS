// Public demo links: a shareable page where anyone can chat with and call an employee (see channel/virtual.ts in the API).
import { z } from "zod";

export const DEMO_BUSY = "This demo is busy, try again tomorrow";
export const DEMO_ENDED = "This demo link has ended";

export const createDemoLinkSchema = z.object({
  label: z.string().trim().min(1).max(80),
  voice: z.boolean().default(true),
  /** The link stops working at this time; omit for no expiry. */
  expiresAt: z.iso.datetime().nullish(),
});
export type CreateDemoLink = z.infer<typeof createDemoLinkSchema>;

export type DemoLinkInfo = {
  id: string;
  employeeId: string;
  label: string;
  token: string;
  /** The page to share: <dashboard>/try/<token>. */
  url: string;
  voice: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  maxConversationsPerDay: number;
  maxCallMinutesPerDay: number;
  createdAt: string;
};
