// WhatsApp broadcasts: the template price table, the cost estimate and the create request.
import { z } from "zod";
import { DATA_KEY, rowData } from "./call-list.ts";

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
 * the rest use the fallback row. `markup` (0.2 = 20%) is added to the table price; `flatPrice` replaces price and markup.
 */
export function estimateBroadcast(phones: string[], category: TemplateCategory, markup: number, flatPrice: number | null) {
  const rows = new Map<string, { code: string; count: number; usd: number }>();
  for (const phone of phones) {
    const digits = phone.replace(/\D/g, "");
    const code = [4, 3, 2, 1].map((n) => digits.slice(0, n)).find((c) => c in META_TEMPLATE_PRICES.byCountry) ?? FALLBACK_CODE;
    const table = META_TEMPLATE_PRICES.byCountry[code] ?? META_TEMPLATE_PRICES.fallback;
    const row = rows.get(code) ?? { code, count: 0, usd: 0 };
    row.count++;
    row.usd += flatPrice ?? table[category] * (1 + markup);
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
