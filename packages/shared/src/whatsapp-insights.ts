// WhatsApp insights (GET /workspaces/:workspaceId/whatsapp/insights, GET /v1/whatsapp/insights).
import { z } from "zod";

export const MAX_INSIGHT_DAYS = 92;

export const whatsappInsightsQuery = z.object({ from: z.iso.date(), to: z.iso.date(), employeeId: z.string().min(1).optional() });

const counts = { sent: z.number().int(), delivered: z.number().int(), read: z.number().int(), replied: z.number().int(), failed: z.number().int() };

/** sent: left us (SENT, DELIVERED, READ, or FAILED after the provider took it). Rates are fractions of sent. */
export const whatsappInsights = z.object({
  ...counts,
  rates: z.object({ delivered: z.number(), read: z.number(), replied: z.number() }),
  topErrors: z.array(z.object({ error: z.string(), count: z.number().int() })),
  byTemplate: z.array(z.object({ template: z.string(), ...counts })),
});
export type WhatsAppInsights = z.output<typeof whatsappInsights>;
