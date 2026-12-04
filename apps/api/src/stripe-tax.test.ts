// Stripe Tax: what Checkout and usage invoice items send with STRIPE_TAX on and off. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripeClient, stripeFromEnv } from "./billing/stripe.ts";

function client(tax: boolean) {
  const bodies: URLSearchParams[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(new URLSearchParams(String(init.body)));
    return Response.json({ id: "x", url: "https://checkout.stripe.test/x" });
  }) as typeof globalThis.fetch;
  return { bodies, stripe: stripeClient({ secretKey: "sk", webhookSecret: "wh", prices: {}, tax, fetch }) };
}
const checkout = { customer: "cus_1", price: "price_1", organizationId: "org_1", successUrl: "https://a.test/ok", cancelUrl: "https://a.test/no" };
const item = { customer: "cus_1", invoice: "in_1", amountCents: 250, description: "Usage", idempotencyKey: "usage-1", metadata: {} };

test("STRIPE_TAX on: Checkout turns on automatic tax and collects the address and tax ids; usage items are tax-exclusive", async () => {
  const { bodies, stripe } = client(true);
  await stripe.checkout(checkout);
  await stripe.addInvoiceItem(item);
  assert.equal(bodies[0]!.get("automatic_tax[enabled]"), "true");
  assert.equal(bodies[0]!.get("billing_address_collection"), "required");
  assert.equal(bodies[0]!.get("customer_update[address]"), "auto");
  assert.equal(bodies[0]!.get("tax_id_collection[enabled]"), "true");
  assert.equal(bodies[1]!.get("tax_behavior"), "exclusive");
});

test("STRIPE_TAX off: nothing about tax is sent; the flag reads only 1", async () => {
  const { bodies, stripe } = client(false);
  await stripe.checkout(checkout);
  await stripe.addInvoiceItem(item);
  assert.ok(![...bodies[0]!.keys(), ...bodies[1]!.keys()].some((k) => /tax/.test(k)));
  const env = { STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "wh" };
  assert.equal(stripeFromEnv({ ...env, STRIPE_TAX: "1" })?.tax, true);
  assert.equal(stripeFromEnv({ ...env, STRIPE_TAX: "" })?.tax, false);
});
