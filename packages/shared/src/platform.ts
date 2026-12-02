// Phase 19: platform administration, for the people who operate the platform, not for organizations. Platform admins sign in
// with their own accounts (email + password + authenticator code), never through Clerk. They see counts, metadata, plan, usage,
// limits, provider connection names and hints, and Clerk members: never messages, customer memory or profiles, document
// contents, transcripts or decrypted secrets.
import { z } from "zod";
import { LIMIT_KEYS, PLANS, type LimitKey, type LimitUsage, type PlanId } from "./billing.ts";

export type OrganizationStatus = "ACTIVE" | "SUSPENDED";
export type OrganizationHealth = "healthy" | "issues" | "inactive" | "suspended";

/** Every non-GET platform request carries this header (CSRF: a custom header forces a CORS preflight). */
export const PLATFORM_REQUEST_HEADER = "x-platform-request";

export type PlatformOrganization = {
  id: string;
  name: string;
  createdAt: string;
  status: OrganizationStatus;
  suspended: boolean;
  plan: PlanId;
  /** Stripe subscription status, "active" on Free. */
  billingStatus: string;
  employees: number;
  workspaces: number;
  /** Conversations started in the last 30 days. */
  conversations30d: number;
  /** Amount billed for usage in the current billing period, USD. */
  billedUsd: number;
  /** The newest conversation activity, if any. */
  lastActivityAt: string | null;
};

export type PlatformOrganizationPage = { data: PlatformOrganization[]; nextCursor: string | null; prevCursor: string | null };

export type PlatformOrganizationSummary = {
  total: number;
  active: number;
  suspended: number;
  byPlan: Record<PlanId, number>;
  newLast30Days: number;
};

export type PlatformAuditEntry = {
  id: string;
  /** A platform admin's id, "cli", "clerk-webhook", or "unknown". */
  actorId: string;
  /** The admin's email when the actor is a platform admin that still exists. */
  actorEmail: string | null;
  action: string;
  ip: string | null;
  organizationId: string | null;
  organizationName: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
};

/** Audit log filters: each category is a fixed set of actions. */
export const PLATFORM_AUDIT_CATEGORIES = {
  signins: ["login_succeeded", "login_failed", "locked", "logout", "recovery_code_used"],
  organizations: ["suspend", "reinstate", "set_limits", "delete_requested", "deleted", "viewed_detail"],
  admins: ["enrolled", "password_changed", "recovery_codes_regenerated", "admin_invited", "two_factor_reset", "admin_disabled", "admin_enabled", "marketplace_reviewer_granted", "marketplace_reviewer_revoked"],
  marketplace: ["marketplace_version_approved", "marketplace_version_rejected", "marketplace_listing_suspended", "marketplace_listing_reinstated", "marketplace_report_resolved"],
} as const;
export type PlatformAuditCategory = keyof typeof PLATFORM_AUDIT_CATEGORIES;

export type PlatformAuditPage = { data: PlatformAuditEntry[]; nextCursor: string | null; prevCursor: string | null };

export type PlatformOrganizationDetail = PlatformOrganization & {
  suspendedAt: string | null;
  suspendedReason: string | null;
  suspendedBy: string | null;
  health: OrganizationHealth;
  billing: { stripeCustomer: boolean; subscription: boolean; periodStart: string; periodEnd: string; cancelAtPeriodEnd: boolean };
  /** Whether limits are enforced on this server (billing on). Custom limits are stored either way. */
  limitsEnforced: boolean;
  limits: (LimitUsage & { planLimit: number; custom: boolean })[];
  overrides: LimitOverrides;
  workspaceList: { id: string; name: string; employees: number; conversations: number }[];
  counts: {
    conversations: number;
    customers: number;
    knowledgeDocuments: number;
    calls: number;
    workflows: number;
    channels: number;
    apiKeys: number;
    webhookEndpoints: number;
    marketplaceListings: number;
  };
  /** Failures in the last 7 days. */
  failures: { documents: number; toolCalls: number; workflowRuns: number; webhookDeliveries: number; evaluations: number };
  /** Clerk's members of the organization; null when Clerk could not be asked. */
  members: { name: string | null; email: string | null; role: string }[] | null;
  /** Provider connections: names and the last characters of each secret field, never the secrets. */
  providers: { id: string; name: string; type: string; providerId: string; hints: Record<string, string>; status: string; isDefault: boolean }[];
  audit: PlatformAuditEntry[];
};

export type PlatformUsageRow = {
  organizationId: string;
  name: string | null;
  costUsd: number;
  billedUsd: number;
  conversations: number;
  messages: number;
  voiceMinutes: number;
  toolCalls: number;
};

export type PlatformUsage = {
  from: string;
  to: string;
  totals: Omit<PlatformUsageRow, "organizationId" | "name">;
  organizations: PlatformUsageRow[];
  /** The ten organizations billed the most in the range. */
  top: PlatformUsageRow[];
  /** Every UTC day in the range up to today, zeros included, for the trend chart. */
  daily: { date: string; billedUsd: number; costUsd: number; conversations: number }[];
};

export type PlatformHealth = {
  /** Workflow runs QUEUED or RUNNING whose time has passed (stuck or backlogged). */
  overdueWorkflowRuns: { id: string; organizationId: string; status: string; runAt: string | null }[];
  /** Webhook deliveries PENDING or FAILED in the last 7 days. */
  webhookDeliveries: { pending: number; failed: number };
  failedDocuments: { id: string; organizationId: string; createdAt: string }[];
  /** Model and provider attempts in the last 24 hours. */
  providers: { attempts: number; failures: number; failureRate: number };
  jobBackend: string;
};

export type PlatformAdminInfo = {
  id: string;
  email: string;
  name: string;
  status: "ACTIVE" | "DISABLED";
  /** False until the enrollment link was used (new, or 2FA reset). */
  enrolled: boolean;
  /** May review the marketplace: approve or reject versions, resolve reports, suspend listings. */
  marketplaceReviewer: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  createdBy: string;
  createdAt: string;
};

export type PlatformMe = { admin: { id: string; email: string; name: string; marketplaceReviewer: boolean } };

export type PlatformSessionInfo = { id: string; ip: string | null; userAgent: string | null; createdAt: string; lastSeenAt: string; current: boolean };

/** An enrollment link: shown once to the admin who made it; valid 24 hours, once. */
export type PlatformEnrollmentLink = { url: string; expiresAt: string };

export type PlatformEnrollmentStart = { otpauthUri: string; qrDataUrl: string; secret: string };

const password = z.string().min(12, "Use at least 12 characters").max(128, "Use at most 128 characters");
const totpCode = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the app");

export const platformLoginSchema = z.object({ email: z.string().trim().max(320), password: z.string().max(128) });
export const platformVerifySchema = z.union([
  z.object({ challenge: z.string().min(1).max(200), code: z.string().trim().max(10) }),
  z.object({ challenge: z.string().min(1).max(200), recoveryCode: z.string().trim().max(40) }),
]);
export const platformEnrollStartSchema = z.object({ password });
export const platformEnrollFinishSchema = z.object({ code: totpCode });
export const platformPasswordSchema = z.object({ currentPassword: z.string().max(128), newPassword: password, code: totpCode });
export const platformCodeSchema = z.object({ code: totpCode });
export const marketplaceReviewerSchema = z.object({ enabled: z.boolean() });
export const platformInviteSchema = z.object({ email: z.email().max(320), name: z.string().trim().min(1).max(200) });

export const platformListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(["active", "suspended"]).optional(),
  plan: z.enum(Object.keys(PLANS) as [PlanId, ...PlanId[]]).optional(),
});

export const platformUsageQuery = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((r) => r.from < r.to && r.to.getTime() - r.from.getTime() <= 366 * 86_400_000, "Choose a range of at most 366 days");

export const suspendSchema = z.object({ reason: z.string().trim().min(1, "Give a reason").max(500) });

export type LimitOverrides = Partial<Record<LimitKey, number>>;
/** Custom limits: each key given replaces the plan's value; null clears it (the plan applies again); a key left out is unchanged. */
export const limitOverridesSchema = z.object({
  overrides: z.partialRecord(z.enum(LIMIT_KEYS), z.number().int().min(0).max(1e9).nullable()),
});

/** Deleting needs the organization's name typed back, so a stale page or a slip cannot delete the wrong one. */
export const deleteOrganizationSchema = z.object({ confirmName: z.string().max(500) });
