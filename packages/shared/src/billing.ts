// Phase 16: plans and their limits, the usage ledger, billing and tenant analytics.
import { z } from "zod";
import { pagingQuery, type CursorPage } from "./paging.ts";
import type { DurationStats } from "./inbox.ts";
import type { ToolExecutionStatus } from "./tool.ts";
import type { WorkflowExecutionStatus } from "./workflow.ts";

export const PLAN_IDS = ["free", "starter", "growth", "scale"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const LIMIT_KEYS = ["employees", "conversations", "messages", "voiceMinutes", "storageMb", "aiUsageUsd", "toolCalls", "voiceClones", "concurrentCalls"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type PlanLimits = Record<LimitKey, number>;

export const LIMIT_LABELS: Record<LimitKey, string> = {
  employees: "AI employees",
  conversations: "Conversations per period",
  messages: "AI messages per period",
  voiceMinutes: "Voice minutes per period",
  storageMb: "Knowledge storage (MB)",
  aiUsageUsd: "AI and provider usage per period (USD)",
  toolCalls: "Tool calls per period",
  voiceClones: "Voice clones",
  concurrentCalls: "Calls at the same time",
};

/**
 * The plans. `monthlyInr` (before GST) is taken from the wallet. `monthlyUsd` is the price elsewhere and must match the Stripe
 * Price named by STRIPE_PRICE_<PLAN>. Usage is charged on top at the same price on every plan: plans differ in limits.
 * `free` is Pay as you go: no monthly fee, nothing works until money is in the wallet. With a wallet the balance replaces the
 * `aiUsageUsd` cap.
 */
// shortcut: plan names, prices and limits are placeholders in code; move them to the database when sales needs custom plans
export const PLANS: Record<PlanId, { name: string; monthlyUsd: number; monthlyInr: number; limits: PlanLimits }> = {
  free: {
    name: "Pay as you go",
    monthlyUsd: 0,
    monthlyInr: 0,
    limits: { employees: 2, conversations: 500, messages: 2_500, voiceMinutes: 150, storageMb: 100, aiUsageUsd: 5, toolCalls: 1_000, voiceClones: 0, concurrentCalls: 1 },
  },
  starter: {
    name: "Starter",
    monthlyUsd: 49,
    monthlyInr: 4_300,
    limits: { employees: 3, conversations: 1_000, messages: 5_000, voiceMinutes: 300, storageMb: 500, aiUsageUsd: 50, toolCalls: 2_000, voiceClones: 1, concurrentCalls: 3 },
  },
  growth: {
    name: "Growth",
    monthlyUsd: 199,
    monthlyInr: 17_500,
    limits: { employees: 10, conversations: 10_000, messages: 50_000, voiceMinutes: 2_000, storageMb: 5_000, aiUsageUsd: 300, toolCalls: 20_000, voiceClones: 3, concurrentCalls: 10 },
  },
  scale: {
    name: "Scale",
    monthlyUsd: 799,
    monthlyInr: 70_300,
    limits: { employees: 50, conversations: 100_000, messages: 500_000, voiceMinutes: 10_000, storageMb: 50_000, aiUsageUsd: 2_000, toolCalls: 200_000, voiceClones: 10, concurrentCalls: 50 },
  },
};

/**
 * Checks whether an organization may use more of some limits; `adding` is what is about to be used (default 1;
 * storageMb in MB). Returns a message safe to show when a limit is reached, else null.
 */
export type UsageLimiter = (organizationId: string, keys: LimitKey[], adding?: Partial<Record<LimitKey, number>>) => Promise<string | null>;

/** Ledger entry kinds. `provider` rows carry money (provider cost and the amount billed); the others count usage. */
export const USAGE_KINDS = ["conversation", "message", "voice_minutes", "tool_call", "workflow_run", "provider"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];
export const USAGE_KIND_LABELS: Record<UsageKind, string> = {
  conversation: "Conversations",
  message: "AI messages",
  voice_minutes: "Voice minutes",
  tool_call: "Tool calls",
  workflow_run: "Workflow runs",
  provider: "Provider usage",
};

export const checkoutSchema = z.object({ plan: z.enum(PLAN_IDS) });

const day = z.coerce.date();
/** A reporting range: `to` is exclusive; at most 366 days. */
export const rangeQuerySchema = z
  .object({ from: day, to: day, workspaceId: z.string().min(1).optional() })
  .refine((r) => r.to > r.from, { path: ["to"], message: "The end must be after the start" })
  .refine((r) => r.to.getTime() - r.from.getTime() <= 366 * 86_400_000, { path: ["to"], message: "At most 366 days" });

/** GET /billing/usage/events: the range's ledger entries, newest first, one page at a time; ?kind= keeps one kind. */
export const usageEventsQuerySchema = z
  .object({ from: day, to: day, kind: z.enum(USAGE_KINDS).optional(), ...pagingQuery })
  .refine((r) => r.to > r.from, { path: ["to"], message: "The end must be after the start" });

// ---- API responses (dates are ISO strings) ----

export type LimitUsage = { key: LimitKey; label: string; used: number; limit: number };

export type InvoiceRecord = {
  id: string;
  number: string | null;
  status: string;
  amountDue: number;
  amountPaid: number;
  currency: string;
  hostedInvoiceUrl: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
};

export type BillingOverview = {
  /** Stripe is configured on the server (plans can be bought); limits are enforced only when billing is on. */
  stripe: boolean;
  enforced: boolean;
  plan: PlanId;
  status: string;
  period: { start: string; end: string };
  cancelAtPeriodEnd: boolean;
  hasSubscription: boolean;
  limits: LimitUsage[];
  usage: UsageSummary;
  invoices: InvoiceRecord[];
  plans: { id: PlanId; name: string; monthlyUsd: number; monthlyInr: number; limits: PlanLimits }[];
  /** The prepaid wallet; null while Razorpay is not set up. */
  wallet: WalletOverview | null;
};

export type UsageSummary = {
  from: string;
  to: string;
  byKind: { kind: UsageKind; quantity: number; events: number }[];
  /** What is billed for usage. Provider cost and the markup are never sent to tenants (company policy). */
  amountUsd: number;
  /** Amount billed per UTC day of the range, oldest first, up to today. */
  daily: { date: string; amountUsd: number }[];
};

/** A ledger entry, pointing at the row it came from. */
export type UsageEventRecord = { id: string; kind: UsageKind; quantity: number; amountUsd: number | null; sourceType: string; sourceId: string; workspaceId: string | null; occurredAt: string; detail: unknown };
export type UsageEventPage = CursorPage<UsageEventRecord>;

export type AnalyticsReport = {
  from: string;
  to: string;
  workspaceId: string | null;
  conversations: { total: number; byChannel: { channel: string; count: number }[] };
  calls: { total: number; completed: number; minutes: number };
  messages: { customer: number; ai: number; agent: number };
  tokens: { input: number; output: number };
  toolExecutions: { total: number; byStatus: { status: ToolExecutionStatus; count: number }[] };
  workflowExecutions: { total: number; byStatus: { status: WorkflowExecutionStatus; count: number }[] };
  resolutions: number;
  escalations: number;
  humanHandoffs: number;
  latency: { aiReply: DurationStats; provider: DurationStats };
  /** Usage billed in the range (the ledger's amounts); provider cost is never shown to tenants. */
  cost: { billedUsd: number; /** Set with a wallet: show the amounts in rupees. */ usdToInr: number | null };
  quality: { evaluations: number; averageScore: number | null; passRate: number | null };
  daily: { date: string; conversations: number; messages: number; billedUsd: number }[];
};

// ---- The prepaid wallet (Razorpay top-ups, in rupees) ----

export const TOP_UP_MIN_INR = 500;
export const TOP_UP_MAX_INR = 500_000;

/** GST state codes: the first two digits of every GSTIN. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
  "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland",
  "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

const gstin = z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter the 15-character GSTIN");
const party = {
  name: z.string().trim().min(2, "Enter the name").max(200),
  address: z.string().trim().min(5, "Enter the address").max(500),
  state: z.string().refine((s) => s in GST_STATES, "Choose the state"),
};
const stateMatches = (v: { state: string; gstin: string | null }) => v.gstin === null || v.gstin.startsWith(v.state);
const STATE_MISMATCH = { path: ["gstin"], message: "The GSTIN belongs to another state" };

/** Who a receipt is made out to. */
export const billingDetailsSchema = z.object({ ...party, gstin: gstin.nullable() }).refine(stateMatches, STATE_MISMATCH);
export type BillingDetails = z.infer<typeof billingDetailsSchema>;
/** Our own registration. Saved: GST is added to every top-up. */
export const platformTaxSchema = z.object({ ...party, gstin }).refine(stateMatches, STATE_MISMATCH);
export type PlatformTax = z.infer<typeof platformTaxSchema>;

/** Banks take up to ₹15,000 without asking the customer each time; this leaves room for 18% GST. */
export const AUTO_TOP_UP_MAX_INR = 12_500;
export const AUTO_TOP_UP_LIMIT_PAISE = 1_500_000;
export const AUTO_TOP_UP_METHODS = ["upi", "card"] as const;
export type AutoTopUpMethod = (typeof AUTO_TOP_UP_METHODS)[number];
export const autoTopUpSchema = z.object({
  /** Below this balance money is added. */
  thresholdInr: z.number().int("Whole rupees only").min(100, "At least ₹100").max(100_000, "At most ₹1,00,000"),
  amountInr: z.number().int("Whole rupees only").min(TOP_UP_MIN_INR, `At least ₹${TOP_UP_MIN_INR}`).max(AUTO_TOP_UP_MAX_INR, `At most ₹${AUTO_TOP_UP_MAX_INR.toLocaleString("en-IN")}`),
});
/** Razorpay needs a phone number for every automatic payment. */
const mobile = z
  .string()
  .transform((s) => s.replace(/[\s()-]/g, "").replace(/^(?:\+?91|0)?(?=[6-9]\d{9}$)/, "+91"))
  .refine((s) => /^\+91[6-9]\d{9}$/.test(s), "Enter a 10-digit Indian mobile number");
/** The first automatic top-up is paid by the customer, which gives the permission for the next ones. */
export const autoTopUpSetupSchema = autoTopUpSchema.extend({ method: z.enum(AUTO_TOP_UP_METHODS), contact: mobile });

export const topUpSchema = z.object({ amountInr: z.number().int("Whole rupees only").min(TOP_UP_MIN_INR, `At least ₹${TOP_UP_MIN_INR}`).max(TOP_UP_MAX_INR) });
/** GET /billing/wallet/entries: the statement, newest first. */
export const walletEntriesQuerySchema = z.object(pagingQuery);
export const walletPlanSchema = z.object({ plan: z.enum(PLAN_IDS) });

export const GST_RATE = 0.18;
/** SAC for hosted software and IT infrastructure services. */
export const GST_SAC = "998315";
export type GstLines = { cgstPaise: number; sgstPaise: number; igstPaise: number };

/** GST on top of an amount: half central and half state within our state, integrated otherwise. */
export function gstOn(amountPaise: number, ourState: string, customerState: string): GstLines {
  if (ourState === customerState) {
    const half = Math.round((amountPaise * GST_RATE) / 2);
    return { cgstPaise: half, sgstPaise: half, igstPaise: 0 };
  }
  return { cgstPaise: 0, sgstPaise: 0, igstPaise: Math.round(amountPaise * GST_RATE) };
}

export const WALLET_ENTRY_KINDS = ["topup", "usage", "plan_fee", "market", "sale"] as const;
export type WalletEntryKind = (typeof WALLET_ENTRY_KINDS)[number];
export const WALLET_ENTRY_LABELS: Record<WalletEntryKind, string> = { topup: "Money added", usage: "Usage", plan_fee: "Plan fee", market: "Marketplace", sale: "Marketplace sale" };

export type WalletOverview = {
  balanceInr: number;
  /** Below this the admins are emailed. */
  low: boolean;
  /** Rupees for a dollar of usage. */
  usdToInr: number;
  /** GST is added to top-ups, so the billing details are needed first. */
  gst: boolean;
  /** Our own state, to show the tax before paying. */
  gstState: string | null;
  details: BillingDetails | null;
  /** The plan that starts when this period ends, when it differs. */
  nextPlan: PlanId | null;
  /** `failed`: why the bank refused; it then stops until an admin saves it again. `pending`: a payment is on its way. */
  autoTopUp: { method: AutoTopUpMethod; thresholdInr: number; amountInr: number; failed: string | null; pending: boolean } | null;
};
export type WalletEntryRecord = { id: string; kind: WalletEntryKind; amountInr: number; description: string; createdAt: string };
export type WalletEntryPage = CursorPage<WalletEntryRecord>;

export type TopUpRecord = {
  id: string;
  receiptNumber: string | null;
  amountPaise: number;
  tax: GstLines | null;
  totalPaise: number;
  paymentId: string | null;
  supplier: PlatformTax | null;
  customer: BillingDetails | null;
  paidAt: string | null;
};
/** What the browser needs to open Razorpay's payment window. */
export type TopUpOrder = { id: string; orderId: string; keyId: string; totalPaise: number; /** Also asks for permission to take later payments. */ mandate?: { customerId: string; method: AutoTopUpMethod } };

/** The month's tax invoice: what was used, with the GST already collected when the money was added. */
export type WalletInvoiceRecord = {
  id: string;
  number: string;
  month: string;
  supplier: PlatformTax;
  customer: BillingDetails;
  taxablePaise: number;
  tax: GstLines;
  vouchers: { receiptNumber: string; amountPaise: number }[];
  createdAt: string;
};
