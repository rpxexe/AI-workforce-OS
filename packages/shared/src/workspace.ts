import { z } from "zod";

export const workspaceSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60),
});

export type Workspace = { id: string; name: string; createdAt: string };

/** What a role may do: members read; admins also change things. */
export const ADMIN_ROLE = "org:admin";

/** A membership's role ("owner", "admin" or "member", or several joined by commas) as one of the two the app checks. */
export const orgRoleOf = (role: string) => (role.split(",").some((r) => r === "owner" || r === "admin") ? ADMIN_ROLE : "org:member");

/** GET /api/auth/me: who is signed in on this browser. `role` is the membership's own ("owner", "admin", "member"). */
export type SignedIn = {
  user: { id: string; name: string; email: string; image: string | null } | null;
  sessionId: string | null;
  /** The active organization; null until one is chosen. */
  orgId: string | null;
  organizations: { id: string; name: string; role: string }[];
};
