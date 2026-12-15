// WhatsApp broadcasts: the template price table, the cost estimate and the create request.
import { z } from "zod";
import { DATA_KEY, rowData } from "./call-list.ts";

export const BROADCAST_STATUSES = ["DRAFT", "SENDING", "PAUSED", "DONE", "CANCELED"] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];
export const BROADCAST_RECIPIENT_STATUSES = ["QUEUED", "SENDING", "SENT", "DELIVERED", "READ", "REPLIED", "FAILED", "SKIPPED"] as const;
export type BroadcastRecipientStatus = (typeof BROADCAST_RECIPIENT_STATUSES)[number];
export const BROADCAST_SKIP_REASONS = ["invalid_number", "opted_out", "duplicate"] as const;
export type BroadcastSkipReason = (typeof BROADCAST_SKIP_REASONS)[number];
/** Meta errors that signal quality or rate trouble: the whole broadcast pauses, whatever the user asked. */
export const BROADCAST_PAUSE_CODES = ["131048", "131056", "130429", "131049"];

export const TEMPLATE_CATEGORIES = ["marketing", "utility", "authentication"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

/**
 * Meta's per-message template rates in USD by the recipient's country (dial code), as on Meta's rate card.
 * shortcut: prices from memory (the card is a JS page and could not be read here), refresh from the URL in `source` before launch.
 */
export const META_TEMPLATE_PRICES: {
  updated: string;
  source: string;
  byCountry: Record<string, Record<TemplateCategory, number>>;
  fallback: Record<TemplateCategory, number>;
} = {
  updated: "2026-12-01",
  source: "https://developers.facebook.com/docs/whatsapp/pricing/",
  byCountry: {
    "91": { marketing: 0.0107, utility: 0.0014, authentication: 0.0014 }, // India
    "1": { marketing: 0.025, utility: 0.004, authentication: 0.0135 }, // United States (also Canada)
    "44": { marketing: 0.0529, utility: 0.022, authentication: 0.0358 }, // United Kingdom
    "971": { marketing: 0.0384, utility: 0.0157, authentication: 0.0157 }, // United Arab Emirates
    "966": { marketing: 0.0455, utility: 0.0107, authentication: 0.0107 }, // Saudi Arabia
    "55": { marketing: 0.0625, utility: 0.0068, authentication: 0.0068 }, // Brazil
    "62": { marketing: 0.0411, utility: 0.02, authentication: 0.02 }, // Indonesia
    "52": { marketing: 0.0305, utility: 0.0085, authentication: 0.0085 }, // Mexico
    "49": { marketing: 0.1365, utility: 0.0456, authentication: 0.0456 }, // Germany
  },
  // Meta's "Other" row.
  fallback: { marketing: 0.0604, utility: 0.02, authentication: 0.0303 },
};

const FALLBACK_CODE = "other";

/**
 * What a broadcast to `phones` (E.164) costs: the longest dial code in the table decides a number's country,
 * the rest use the fallback row. `markup` (0.2 = 20%) is added to the price; `flatPrice` (BILLING_PRICE_WHATSAPP_TEMPLATE) replaces the table price.
 */
export function estimateBroadcast(phones: string[], category: TemplateCategory, markup: number, flatPrice: number | null) {
  const rows = new Map<string, { code: string; count: number; usd: number }>();
  for (const phone of phones) {
    const digits = phone.replace(/\D/g, "");
    const code = [4, 3, 2, 1].map((n) => digits.slice(0, n)).find((c) => c in META_TEMPLATE_PRICES.byCountry) ?? FALLBACK_CODE;
    const table = META_TEMPLATE_PRICES.byCountry[code] ?? META_TEMPLATE_PRICES.fallback;
    const row = rows.get(code) ?? { code, count: 0, usd: 0 };
    row.count++;
    row.usd += (flatPrice ?? table[category]) * (1 + markup);
    rows.set(code, row);
  }
  const byCountry = [...rows.values()].map((r) => ({ ...r, usd: Number(r.usd.toFixed(6)) }));
  return { recipients: phones.length, costUsd: Number(byCountry.reduce((a, r) => a + r.usd, 0).toFixed(6)), byCountry };
}

export const createBroadcastSchema = z.object({
  employeeId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  template: z.object({
    name: z.string().trim().min(1).max(512),
    language: z.string().trim().min(2).max(20),
    category: z.enum(TEMPLATE_CATEGORIES),
    /** Twilio's Content SID. */
    contentSid: z.string().trim().min(1).max(64).optional(),
  }),
  /** One entry per template variable, in order: a sheet column's key or fixed text. */
  mapping: z.array(z.union([z.object({ column: z.string().regex(DATA_KEY) }), z.object({ text: z.string().max(300) })])).max(10),
  recipients: z.array(z.object({ phone: z.string().trim().max(40), data: rowData })).min(1).max(10_000),
  defaultCountryCode: z.string().regex(/^\+[1-9]\d{0,3}$/).default("+91"),
});
export type CreateBroadcast = z.infer<typeof createBroadcastSchema>;

export const estimateBroadcastSchema = z.object({
  employeeId: z.string().min(1),
  phones: z.array(z.string().trim().max(40)).max(10_000),
  category: z.enum(TEMPLATE_CATEGORIES),
  defaultCountryCode: z.string().regex(/^\+[1-9]\d{0,3}$/).default("+91"),
});
/** `billed`: false when the number is the organization's own connection (Meta bills it directly; the cost is Meta's price). */
export type BroadcastEstimate = ReturnType<typeof estimateBroadcast> & { billed: boolean };

export type BroadcastTemplate = CreateBroadcast["template"];
export type BroadcastMapping = CreateBroadcast["mapping"];
export type BroadcastSummary = {
  id: string;
  name: string;
  employeeId: string;
  employeeName: string;
  template: BroadcastTemplate;
  mapping: BroadcastMapping;
  status: BroadcastStatus;
  pauseReason: string | null;
  estimatedCostUsd: number;
  dailyLimit: number;
  counts: Record<BroadcastRecipientStatus, number>;
  total: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};
export type BroadcastRecipientRow = {
  id: string;
  phone: string;
  data: Record<string, string>;
  status: BroadcastRecipientStatus;
  skipReason: BroadcastSkipReason | null;
  error: string | null;
  sentAt: string | null;
};
export type BroadcastDetail = BroadcastSummary & { recipients: BroadcastRecipientRow[] };
/** What creating returns: duplicates get no row, so every skipped number is listed here with its reason. */
export type BroadcastCreated = BroadcastDetail & { skipped: { phone: string; skipReason: BroadcastSkipReason }[] };
