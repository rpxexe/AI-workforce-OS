// Everything Razorpay-specific lives in this file: its REST API (fetch, Basic auth, no SDK) and its webhook signature.
// The wallet speaks in top-ups and paise.
import { createHmac, timingSafeEqual } from "node:crypto";

export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret: string; apiBase?: string; fetch?: typeof fetch };
export type RazorpayPayment = { id: string; amount: number; currency: string; status: string; token_id?: string | null; error_description?: string | null };

/** A refusal or an unreachable Razorpay, with its own description (it names no secrets). */
export class RazorpayError extends Error {
  /** Razorpay answered no, so nothing was taken. Otherwise it is not known. */
  refused = false;
}

export function razorpayClient(config: RazorpayConfig) {
  const base = config.apiBase ?? "https://api.razorpay.com";
  const authorization = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;

  async function call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: object): Promise<T> {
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
    if (!res.ok || !data) {
      const err = new RazorpayError(`Razorpay: ${data?.error?.description ?? `error ${res.status}`}`);
      err.refused = res.status >= 400 && res.status < 500;
      throw err;
    }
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

    /** An order whose payment also gives permission for later ones, up to `maxPaise` each, whenever we ask. */
    createMandateOrder: (o: { amountPaise: number; receipt: string; customerId: string; method: "upi" | "card"; maxPaise: number }) =>
      call<{ id: string }>("POST", "/v1/orders", {
        amount: o.amountPaise,
        currency: "INR",
        receipt: o.receipt,
        customer_id: o.customerId,
        method: o.method,
        payment_capture: true,
        token: { max_amount: o.maxPaise, frequency: "as_presented" },
      }),

    /** The customer with this email and phone, made when there is none. */
    customer: (c: { email: string; contact: string; name: string }) => call<{ id: string }>("POST", "/v1/customers", { ...c, fail_existing: "0" }),

    createChargeOrder: (o: { amountPaise: number; receipt: string }) =>
      call<{ id: string }>("POST", "/v1/orders", { amount: o.amountPaise, currency: "INR", receipt: o.receipt, payment_capture: true }),

    /** Takes the order's amount with a mandate. The bank tells the customer a day before, so the money comes one to two days later. */
    charge: (c: { amountPaise: number; orderId: string; customerId: string; tokenId: string; method: "upi" | "card"; email: string; contact: string }) =>
      call<{ razorpay_payment_id?: string }>("POST", "/v1/payments/create/recurring", {
        email: c.email,
        contact: c.contact,
        amount: c.amountPaise,
        currency: "INR",
        order_id: c.orderId,
        customer_id: c.customerId,
        token: c.tokenId,
        recurring: true,
        description: "Automatic top-up",
        ...(c.method === "upi" && { method: "upi" }),
      }),

    /** Ends a mandate: a UPI one is cancelled at the bank, a card's token is deleted. */
    endMandate: (m: { customerId: string; tokenId: string; method: "upi" | "card" }) => {
      const path = `/v1/customers/${encodeURIComponent(m.customerId)}/tokens/${encodeURIComponent(m.tokenId)}`;
      return m.method === "upi" ? call<object>("PUT", `${path}/cancel`) : call<object>("DELETE", path);
    },

    payment: (id: string) => call<RazorpayPayment>("GET", `/v1/payments/${encodeURIComponent(id)}`),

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
