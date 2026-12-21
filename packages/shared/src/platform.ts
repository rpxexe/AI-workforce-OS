// Phase 19: platform administration, for the people who operate the platform, not for organizations. Platform admins sign in
// with their own accounts (email + password + authenticator code), never through customer sign-in. They see counts, metadata, plan, usage,
// limits, provider connection names and hints, and members: never messages, customer memory or profiles, document
// contents, transcripts or decrypted secrets.
import { z } from "zod";
import { LIMIT_KEYS, PLANS, platformTaxSchema, type PlatformTax, type LimitKey, type LimitUsage, type PlanId } from "./billing.ts";
import { PROVIDER_CATALOG, type ProviderField, type ProviderMeta, type TestConnectionResult } from "./providers.ts";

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
  /** A platform admin's id, "cli", "unknown", or the user id of an owner who deleted their organization ("clerk-webhook" in old rows). */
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
  admins: ["enrolled", "password_changed", "recovery_codes_regenerated", "admin_invited", "two_factor_reset", "admin_disabled", "admin_enabled", "admin_deleted", "marketplace_reviewer_granted", "marketplace_reviewer_revoked", "admin_permissions_changed", "owner_granted", "owner_removed"],
  settings: ["default_provider_changed", "default_provider_removed", "prices_changed", "tax_changed", "app_controls_changed"],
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
  members: { name: string; email: string; role: string }[];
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

/**
 * OWNER: everything, and the only one who manages admins, default providers, prices and app controls. Given only on the server
 * (platform:make-owner), never from the website. STAFF: reads everything, changes only what its permissions name.
 */
export type PlatformRole = "OWNER" | "STAFF";

/** What an owner can let a staff member change. Marketplace review is its own switch; deleting an organization stays with owners. */
export const PLATFORM_PERMISSIONS = {
  limits: { label: "Change limits", help: "Set custom limits for an organization" },
  suspend: { label: "Suspend organizations", help: "Suspend and reinstate an organization" },
  incidents: { label: "Status incidents", help: "Post and resolve incidents on the public status page" },
} as const;
export type PlatformPermission = keyof typeof PLATFORM_PERMISSIONS;
export const PLATFORM_PERMISSION_IDS = Object.keys(PLATFORM_PERMISSIONS) as [PlatformPermission, ...PlatformPermission[]];

export type PlatformAdminInfo = {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  /** Every permission for an owner. */
  permissions: PlatformPermission[];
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

export type PlatformMe = { admin: { id: string; email: string; name: string; role: PlatformRole; permissions: PlatformPermission[]; marketplaceReviewer: boolean } };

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
export const adminPermissionsSchema = z.object({ permissions: z.array(z.enum(PLATFORM_PERMISSION_IDS)).max(20) });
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

// ---- what owners control: the platform's own AI and speech providers, prices, and the app's switches ----

export const DEFAULT_PROVIDER_TYPES = ["llm", "stt", "tts", "telephony", "messaging", "email", "search", "storage", "embedding"] as const;
export type DefaultProviderType = (typeof DEFAULT_PROVIDER_TYPES)[number];

/** What an owner can choose from: the catalog, less what cannot serve every customer, plus what only the platform sets. */
export type DefaultProviderMeta = Omit<ProviderMeta, "type"> & { type: DefaultProviderType };
const PLATFORM_FIELDS: Record<string, ProviderField[]> = {
  // Exotel's API does not say which numbers an account owns, so without this list a customer could claim any number.
  "telephony/exotel": [{ key: "numbers", label: "Phone numbers customers may use", kind: "text", required: true, placeholder: "+918012345678, +918012345679", help: "Every ExoPhone customers may use, separated by commas. Exotel does not let us check this ourselves." }],
};
export const PLATFORM_CATALOG: DefaultProviderMeta[] = [
  ...PROVIDER_CATALOG.filter(
    (p): p is ProviderMeta & { type: Exclude<DefaultProviderType, "embedding"> } =>
      p.status === "supported" &&
      (DEFAULT_PROVIDER_TYPES as readonly string[]).includes(p.type) &&
      // Phone calls need speech recognition that works live.
      (p.type !== "stt" || p.capabilities.includes("live")) &&
      // One OmniDimension agent would talk on every customer's calls instead of their own employee.
      p.id !== "omnidimension",
  ).map((p) => {
    // Without these Vonage cannot say whether the account owns a number, and a customer could claim any.
    const credentialFields = p.id === "vonage" ? p.credentialFields.map((f) => (["apiKey", "apiSecret"].includes(f.key) ? { ...f, required: true, help: "Checks that a number a customer adds is yours" } : f)) : p.credentialFields;
    return { ...p, credentialFields, configFields: [...p.configFields, ...(PLATFORM_FIELDS[`${p.type}/${p.id}`] ?? [])] };
  }),
  ...[
    { id: "openrouter", name: "OpenRouter", models: ["openai/text-embedding-3-small"], docsUrl: "https://openrouter.ai/docs" },
    { id: "openai", name: "OpenAI", models: ["text-embedding-3-small"], docsUrl: "https://platform.openai.com/docs/guides/embeddings" },
  ].map(
    (p): DefaultProviderMeta => ({
      ...p,
      type: "embedding",
      status: "supported",
      capabilities: ["embed"],
      credentialFields: [{ key: "apiKey", label: "API key", kind: "secret", required: true }],
      configFields: [{ key: "model", label: "Model", kind: "text", required: true, placeholder: p.models[0], help: "It must give 1,536 numbers per text. The test checks this." }],
    }),
  ),
];
export const platformProviderMeta = (type: string, id: string) => PLATFORM_CATALOG.find((p) => p.type === type && p.id === id);

/** A provider for organizations that have not connected their own. */
export type PlatformDefaultProvider = {
  /** null: not saved here (.env, or none). */
  id: string | null;
  /** Serves everyone without their own; for numbers and files, the new ones. */
  isDefault: boolean;
  type: DefaultProviderType;
  /** saved: set on this page. env: from the server's .env. none: nothing serves this type. */
  source: "saved" | "env" | "none";
  /** A catalog id, or the adapter's name when it comes from .env. */
  providerId: string | null;
  model: string | null;
  configuration: Record<string, unknown>;
  /** The last characters of each secret; the secrets themselves are never sent. */
  hints: Record<string, string>;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Saved but unusable (its key cannot be opened), so .env serves the type meanwhile. */
  problem: string | null;
  /** Phone or WhatsApp numbers, email addresses or files that depend on this account; it cannot be removed while there are any. */
  inUse: number;
  /** Addresses to enter in the provider's console, by name. Owners only. */
  webhookUrls: Record<string, string> | null;
  /** Embedding: not used yet, documents are being converted for it. */
  preparing: { done: number; total: number; error: string | null } | null;
};

const price = z.number().min(0).max(1000).nullable();
/** What the platform's own services cost us, in US dollars, and the markup (0.3 = 30%) added for the customer. null: not priced. */
export const platformPricesSchema = z.object({
  markup: z.number().min(0).max(20),
  sttPerMinute: price,
  ttsPer1kChars: price,
  callPerMinute: price,
  webCallPerMinute: z.number().min(0).max(1000),
  /** null: the price of a call minute. */
  bridgePerMinute: price,
  emailPerSend: price,
  smsPerSend: price,
  /** null: Meta's price for the country. */
  whatsappTemplatePerSend: price,
  // Added with the wallet; prices saved before it get these values. Fees for using the platform are charged as they are, without the markup.
  /** A call minute on the customer's own phone account. */
  ownCallPerMinute: z.number().min(0).max(1000).default(0.02),
  /** An AI reply (calls aside) written with the customer's own AI key. */
  ownMessage: z.number().min(0).max(1000).default(0.002),
  /** A tool an employee used, and a workflow run. */
  toolCall: z.number().min(0).max(1000).default(0.001),
  workflowRun: z.number().min(0).max(1000).default(0.002),
  /** What Twilio or Telnyx takes for each WhatsApp message, in or out, on the platform's numbers. */
  whatsappCarrierPerMessage: z.number().min(0).max(1000).default(0.005),
  /** A GB kept in the database for a month; files in a saved storage have that storage's price. */
  databaseGbMonth: z.number().min(0).max(1000).default(0.35),
  /** Rupees the wallet pays for a dollar of usage. */
  usdToInr: z.number().min(1).max(1000).default(88),
});
export type PlatformPrices = z.infer<typeof platformPricesSchema>;

export type PlatformControls = { signupsOpen: boolean; aiPaused: boolean };

export type PlatformDefaults = {
  /** False without AI_CREDENTIALS_KEY on the server: keys cannot be stored. */
  canStoreKeys: boolean;
  /** The default of each type. */
  providers: PlatformDefaultProvider[];
  /** Every other saved account, ready to become the default. Empty for staff. */
  others: PlatformDefaultProvider[];
  /** null for staff, as are the controls. */
  prices: (PlatformPrices & { source: "saved" | "env" }) | null;
  controls: PlatformControls | null;
  /** Our GST registration; null: none saved (or staff). */
  tax: PlatformTax | null;
};

const defaultProviderBody = {
  providerId: z.string().min(1).max(100),
  /** Left out: the saved ones, when the provider and its address stay the same. */
  credentials: z.record(z.string(), z.string().max(10_000)).default({}),
  configuration: z.record(z.string(), z.unknown()).default({}),
};
export const testDefaultProviderSchema = z.object(defaultProviderBody);
export const saveDefaultProviderSchema = z.object({ ...defaultProviderBody, /** false: only save it, next to the default one. */ asDefault: z.boolean().default(true), code: totpCode });
export const removeDefaultProviderSchema = z.object({ /** Left out: the default. */ id: z.string().max(100).optional(), code: totpCode });
export const saveTaxSchema = z.object({ /** null: stop adding GST. */ tax: platformTaxSchema.nullable(), code: totpCode });
export const savePricesSchema = z.object({ /** null: back to the server's .env. */ prices: platformPricesSchema.nullable(), code: totpCode });
export const saveControlsSchema = z.object({ signupsOpen: z.boolean(), aiPaused: z.boolean(), code: totpCode });
export type DefaultProviderTest = TestConnectionResult;
