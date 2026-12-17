// Everything Razorpay-specific lives in this file: its REST API (fetch, Basic auth, no SDK) and its webhook signature.
// The wallet speaks in top-ups and paise.
import { createHmac, timingSafeEqual } from "node:crypto";

export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret: string; apiBase?: string; fetch?: typeof fetch };
export type RazorpayPayment = { id: string; amount: number; currency: string; status: string };

/** A refusal or an unreachable Razorpay, with its own description (it names no secrets). */
export class RazorpayError extends Error {}

export function razorpayClient(config: RazorpayConfig) {
  const base = config.apiBase ?? "https://api.razorpay.com";
  const authorization = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;

  async function call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    let res: Response;
    try {
      res = await (config.fetch ?? fetch)(`${base}${path}`, {
        method,
        headers: { authorization, ...(body && { "content-type": "application/json" }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new RazorpayError("Razorpay could not be reached. Try again.", { cause: err });
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: { description?: string } }) | null;
    if (!res.ok || !data) throw new RazorpayError(`Razorpay: ${data?.error?.description ?? `error ${res.status}`}`);
    return data;
  }

  return {
    keyId: config.keyId,

    /** `receipt` is unique at Razorpay (40 characters), so a repeated request never makes a second order. */
    createOrder: (o: { amountPaise: number; receipt: string; notes: Record<string, string> }) =>
      call<{ id: string }>("POST", "/v1/orders", {
        amount: o.amountPaise,
        currency: "INR",
        receipt: o.receipt,
        notes: o.notes,
        // Takes the money at once whatever the account's setting; a payment not captured in time is returned to the customer.
        payment: { capture: "automatic", capture_options: { automatic_expiry_period: 12, manual_expiry_period: 7200, refund_speed: "normal" } },
      }),

    payments: async (orderId: string) => (await call<{ items: RazorpayPayment[] }>("GET", `/v1/orders/${encodeURIComponent(orderId)}/payments`)).items,

    /** Checks X-Razorpay-Signature (HMAC-SHA256 of the raw body) and returns the event, or null if forged. */
    verify(rawBody: string, signature: string | undefined): { event: string; payload?: { order?: { entity?: { id?: string } } } } | null {
      const expected = Buffer.from(createHmac("sha256", config.webhookSecret).update(rawBody).digest("hex"));
      const given = Buffer.from(signature ?? "");
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      try {
        return JSON.parse(rawBody);
      } catch {
        return null;
      }
    },
  };
}
export type Razorpay = ReturnType<typeof razorpayClient>;

/** Razorpay from .env, or null unless all three are set. */
export function razorpayFromEnv(env: Record<string, string | undefined> = process.env): RazorpayConfig | null {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret } = env;
  return keyId && keySecret && webhookSecret ? { keyId, keySecret, webhookSecret } : null;
}
