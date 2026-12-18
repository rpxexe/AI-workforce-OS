// Phase 18: the AI Employee Marketplace. A package is data only (texts, lists, a form for its settings): nothing in it
// runs. Installing renders its template into a new employee owned by the installing organization.
import { z } from "zod";
import { dayRangeQuery, pagingQuery, type CursorPage } from "./paging.ts";
import { AVATARS, LANGUAGES } from "./employee.ts";
import { PROVIDER_TYPES } from "./providers.ts";
import { TOOL_NAMES, type ToolName } from "./tool.ts";

export const MARKETPLACE_CATEGORIES = {
  support: "Customer support",
  sales: "Sales",
  scheduling: "Scheduling",
  operations: "Operations",
  hr: "HR and recruiting",
  other: "Other",
} as const;
export type MarketplaceCategory = keyof typeof MARKETPLACE_CATEGORIES;

export const MARKETPLACE_INDUSTRIES = {
  general: "Any industry",
  retail: "Retail and e-commerce",
  healthcare: "Healthcare",
  finance: "Finance and insurance",
  real_estate: "Real estate",
  education: "Education",
  hospitality: "Travel and hospitality",
  software: "Software and SaaS",
} as const;
export type MarketplaceIndustry = keyof typeof MARKETPLACE_INDUSTRIES;

const keysOf = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** MAJOR.MINOR.PATCH, numbers only. */
export const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** -1, 0 or 1, like a sort comparator. Both must match SEMVER. */
export const compareVersions = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! < y![i]! ? -1 : 1;
  return 0;
};

/** A setting the installing organization fills in. Its value replaces {{key}} in the template's texts. */
export const configFieldSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lower-case letters, digits and _, like company_name"),
    label: z.string().trim().min(1, "Enter a label").max(80, "Use at most 80 characters"),
    type: z.enum(["text", "number", "boolean", "select"]),
    required: z.boolean().default(false),
    help: z.string().trim().max(200, "Use at most 200 characters").default(""),
    /** The choices of a select. */
    options: z.array(z.string().trim().min(1, "A choice cannot be empty").max(80, "Use at most 80 characters per choice")).max(20, "Use at most 20 choices").default([]),
  })
  .strict()
  .refine((f) => f.type !== "select" || f.options.length > 0, { path: ["options"], message: "A select needs options" });
export type ConfigField = z.infer<typeof configFieldSchema>;

/** The parts of an employee a package provides. Working hours, escalation and tools stay the installer's. */
export const templateSchema = z
  .object({
    role: z.string().trim().min(1, "Enter a role, like Receptionist").max(80, "Use at most 80 characters"),
    description: z.string().trim().max(500, "Use at most 500 characters").default(""),
    personality: z.string().trim().max(2000, "Use at most 2,000 characters").default(""),
    systemInstructions: z.string().trim().max(20000, "Use at most 20,000 characters"),
    goals: z.array(z.string().trim().min(1).max(200, "Keep each goal under 200 characters")).max(20, "Use at most 20 goals").default([]),
    language: z.enum(keysOf(LANGUAGES)),
    avatar: z.enum(AVATARS),
  })
  .strict();
export type EmployeeTemplate = z.infer<typeof templateSchema>;

export const pricingSchema = z
  .object({
    model: z.enum(["free", "one_time", "monthly"]),
    /** In the currency's smallest unit; 0 when free. */
    amount: z.number({ error: "Enter an amount" }).int("Use whole cents").min(0, "Use 0 or more").max(100_000_00, "Use at most 10,000,000 cents"),
    currency: z.enum(["usd", "eur", "gbp", "inr"]),
  })
  .strict()
  .refine((p) => (p.model === "free") === (p.amount === 0), { path: ["amount"], message: "Free means 0; a price needs an amount" });
export type Pricing = z.infer<typeof pricingSchema>;

/**
 * One submitted version of a listing: everything consumers see and install. Strict: unknown fields (code, scripts,
 * URLs to fetch) are refused, not ignored. Immutable once submitted; a change is a new version.
 */
export const marketplaceVersionSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name").max(80, "Use at most 80 characters"),
    description: z.string().trim().min(1, "Enter a short description").max(500, "Use at most 500 characters"),
    category: z.enum(keysOf(MARKETPLACE_CATEGORIES)),
    industry: z.enum(keysOf(MARKETPLACE_INDUSTRIES)),
    version: z.string().regex(SEMVER, "Use a version like 1.0.0"),
    changelog: z.string().trim().max(2000, "Use at most 2,000 characters").default(""),
    capabilities: z.array(z.string().trim().min(1).max(120, "Keep each capability under 120 characters")).max(20, "Use at most 20 capabilities").default([]),
    /** Provider types the employee needs connected (Settings > Providers) or provided by the platform. */
    requiredIntegrations: z.array(z.enum(PROVIDER_TYPES)).max(PROVIDER_TYPES.length).default([]),
    /** Built-in tools the employee needs; the installer approves each and configures them (hosts, URLs). */
    requiredPermissions: z.array(z.enum(TOOL_NAMES)).max(TOOL_NAMES.length).default([]),
    configSchema: z.array(configFieldSchema).max(20).default([]),
    /** Markdown. */
    documentation: z.string().trim().max(50_000, "Use at most 50,000 characters").default(""),
    pricing: pricingSchema.default({ model: "free", amount: 0, currency: "usd" }),
    template: templateSchema,
  })
  .strict()
  .refine((v) => new Set(v.configSchema.map((f) => f.key)).size === v.configSchema.length, { path: ["configSchema"], message: "Setting keys must be unique" })
  .refine((v) => new Set(v.requiredPermissions).size === v.requiredPermissions.length, { path: ["requiredPermissions"], message: "List each tool once" });
export type MarketplaceVersionInput = z.input<typeof marketplaceVersionSchema>;
export type MarketplaceManifest = z.infer<typeof marketplaceVersionSchema>;

/** Values for a version's settings: text, numbers and booleans only. */
export const configValuesSchema = z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()]));
export type ConfigValues = z.infer<typeof configValuesSchema>;

/** Checks values against a version's settings: required ones present, each the right type. Returns the values with defaults dropped in. */
export function checkConfigValues(fields: ConfigField[], values: ConfigValues): { ok: true; values: ConfigValues } | { ok: false; path: string; message: string } {
  const out: ConfigValues = {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === undefined || v === "") {
      if (f.required) return { ok: false, path: f.key, message: `${f.label} is required` };
      out[f.key] = f.type === "boolean" ? false : "";
      continue;
    }
    const ok =
      (f.type === "text" && typeof v === "string") ||
      (f.type === "number" && typeof v === "number" && Number.isFinite(v)) ||
      (f.type === "boolean" && typeof v === "boolean") ||
      (f.type === "select" && typeof v === "string" && f.options.includes(v));
    if (!ok) return { ok: false, path: f.key, message: `${f.label} has an invalid value` };
    out[f.key] = v;
  }
  return { ok: true, values: out };
}

/** Replaces {{key}} with the setting's value. Plain text substitution: no expressions, no code. */
export const renderTemplate = (text: string, values: ConfigValues) =>
  text.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (all, key: string) => (key in values ? String(values[key]) : all));

/** The {{keys}} a text uses. */
export const placeholdersOf = (text: string) => [...text.matchAll(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g)].map((m) => m[1]!);

// ---- requests ----

/** The tools the installer approves, each with its settings (allowed hosts, webhook URL). Must cover the version's requiredPermissions exactly. */
const approvedToolsSchema = z.array(z.object({ name: z.enum(TOOL_NAMES), config: z.record(z.string(), z.unknown()).default({}) })).max(TOOL_NAMES.length);

export const installSchema = z.object({
  versionId: z.string().min(1),
  /** The new employee's name; defaults to the listing's. */
  name: z.string().trim().min(1).max(80).optional(),
  config: configValuesSchema.default({}),
  approvedTools: approvedToolsSchema.default([]),
  /** The installer read the permissions and data access the version asks for. */
  acceptTerms: z.literal(true, { error: "Review and accept the permissions first" }),
});
export type InstallRequest = z.input<typeof installSchema>;

export const upgradeSchema = z.object({
  versionId: z.string().min(1),
  config: configValuesSchema.optional(),
  /** Settings for tools the new version adds; tools already granted keep theirs. */
  approvedTools: approvedToolsSchema.default([]),
  acceptTerms: z.literal(true, { error: "Review and accept the permissions first" }),
});
export type UpgradeRequest = z.input<typeof upgradeSchema>;

export const listingReviewSchema = z.object({ rating: z.number().int().min(1).max(5), body: z.string().trim().max(2000).default("") });
export const listingReportSchema = z.object({
  reason: z.enum(["malicious", "data_exfiltration", "misleading", "offensive", "broken", "other"]),
  details: z.string().trim().min(1, "Describe the problem").max(2000),
});
export const marketplaceDecisionSchema = z.object({ decision: z.enum(["approve", "reject"]), notes: z.string().trim().max(2000).default("") });
export const listingStatusSchema = z.object({ suspended: z.boolean(), reason: z.string().trim().max(500).default("") });
export const resolveReportSchema = z.object({ resolution: z.string().trim().min(1, "Say what was done").max(1000) });
export const listingsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.enum(keysOf(MARKETPLACE_CATEGORIES)).optional(),
  industry: z.enum(keysOf(MARKETPLACE_INDUSTRIES)).optional(),
});

// ---- responses (dates are ISO strings) ----

export type ScanFinding = { severity: "block" | "warn"; field: string; message: string };
export type VersionStatus = "PENDING_REVIEW" | "APPROVED" | "REJECTED";

export type MarketplaceVersion = MarketplaceManifest & {
  id: string;
  status: VersionStatus;
  findings: ScanFinding[];
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

export type ListingSummary = {
  id: string;
  publisher: string;
  name: string;
  description: string;
  category: MarketplaceCategory;
  industry: MarketplaceIndustry;
  version: string;
  pricing: Pricing;
  rating: number | null;
  ratingCount: number;
  installs: number;
};

export type ListingReview = { rating: number; body: string; mine: boolean; createdAt: string };

export type ListingDetail = ListingSummary & {
  /** The latest approved version, the one installs get. */
  latest: MarketplaceVersion;
  /** Approved versions, newest first (changelog). */
  history: Pick<MarketplaceVersion, "id" | "version" | "changelog" | "createdAt">[];
  reviews: ListingReview[];
  /** Whether the caller's organization installed it (reviews need an install). */
  installed: boolean;
  /** Provider types the organization has a connection for. */
  connectedIntegrations: string[];
};

export type PublisherListing = {
  id: string;
  status: "ACTIVE" | "SUSPENDED";
  suspendedReason: string | null;
  installs: number;
  rating: number | null;
  ratingCount: number;
  /** Newest first. */
  versions: MarketplaceVersion[];
};

export type InstalledTemplate = {
  id: string;
  listingId: string | null;
  listingName: string;
  employeeId: string;
  employeeName: string;
  version: string;
  permissions: ToolName[];
  config: ConfigValues;
  installedAt: string;
  updatedAt: string;
  /** The latest approved version when newer than the installed one, with the tools it adds. */
  update: { versionId: string; version: string; changelog: string; newPermissions: ToolName[]; configSchema: ConfigField[] } | null;
  /** Set when the platform suspended the listing. */
  suspended: boolean;
  /** A paid listing: what was paid at install, and for monthly ones the month paid up to. Null when free. */
  payment: { model: "one_time" | "monthly"; priceInr: number; paidUntil: string | null; lapsed: boolean } | null;
};

export type ReviewQueue = {
  pending: (MarketplaceVersion & { listingId: string; publisher: string })[];
  reports: { id: string; listingId: string; listingName: string; reason: string; details: string; createdAt: string }[];
  suspended: { id: string; name: string; reason: string | null }[];
};

export type MarketplaceAuditEntry = { id: string; actorId: string; action: string; listingId: string | null; targetId: string; detail: Record<string, unknown>; createdAt: string };
/** GET /marketplace/audit: newest first, one page at a time, optionally within ?from= and ?to=. */
export const marketplaceAuditQuery = z.object({ ...dayRangeQuery, ...pagingQuery });
export type MarketplaceAuditPage = CursorPage<MarketplaceAuditEntry>;

export type MarketplaceSettings = { monetization: boolean };
