// The prepaid wallet with a fake Razorpay: money is added once and only when Razorpay says it was captured, usage and plan fees are
// taken once, an empty wallet refuses new use, GST and receipts, and who may do what. Needs the database from .env.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, gstOn, PLANS, type BillingOverview, type ChatStreamEvent, type EmployeeDetail, type PlatformTax, type TopUpOrder, type TopUpRecord, type WalletEntryPage, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { razorpayClient, type RazorpayPayment } from "./billing/razorpay.ts";
import { walletService } from "./billing/wallet.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const org = newOrg();
const other = newOrg();
const RATE = 100;
const SECRET = "rzp_webhook_secret";
const orders = new Map<string, { amount: number; receipt: string; capture: string; payments: RazorpayPayment[] }>();
const fakeRazorpay = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input));
  assert.equal(new Headers(init?.headers).get("authorization"), `Basic ${Buffer.from("rzp_test:secret").toString("base64")}`);
  if (init?.method === "POST" && pathname === "/v1/orders") {
    const body = JSON.parse(String(init.body)) as { amount: number; currency: string; receipt: string; payment: { capture: string } };
    assert.equal(body.currency, "INR");
    const id = `order_${randomUUID()}`;
    orders.set(id, { amount: body.amount, receipt: body.receipt, capture: body.payment.capture, payments: [] });
    return Response.json({ id });
  }
  const order = orders.get(pathname.split("/")[3] ?? "");
  return order ? Response.json({ items: order.payments }) : Response.json({ error: { description: "no such order" } }, { status: 400 });
}) as typeof fetch;
const razorpay = { keyId: "rzp_test", keySecret: "secret", webhookSecret: SECRET, fetch: fakeRazorpay };

const fake: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: "Hi" };
    yield { type: "done", inputTokens: 10, outputTokens: 2, costUsd: 0.01 };
  },
};

let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
const mails: { to: string; subject: string }[] = [];
let tax: PlatformTax | null = null;
/** The same wallet as the app's, with its tax and mail in the test's hands. */
const wallet = () =>
  walletService({
    razorpay: razorpayClient(razorpay),
    usdToInr: () => RATE,
    tax: () => tax,
    mail: () => ({ sender: { send: async (m: { to: string; subject: string }) => (mails.push(m), { id: "m" }) } as never, from: "a@example.com", name: "fake", cost: null }),
    dashboardOrigin: "https://app.test",
    log: app.log,
  });

const call = (method: "GET" | "POST" | "PUT", url: string, headers: Record<string, string>, payload?: object) => app.inject({ method, url, headers, ...(payload && { payload }) });
const overview = async () => (await call("GET", "/billing", memberOf(org))).json<BillingOverview>();
const balance = async () => Number((await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: org } })).balanceInr);
const pay = (orderId: string, over: Partial<RazorpayPayment> = {}) =>
  orders.get(orderId)!.payments.push({ id: `pay_${randomUUID()}`, amount: orders.get(orderId)!.amount, currency: "INR", status: "captured", ...over });
const start = async (amountInr: number) => {
  const res = await call("POST", "/billing/wallet/top-ups", adminOf(org), { amountInr });
  assert.equal(res.statusCode, 200, res.payload);
  return res.json<TopUpOrder>();
};
const check = async (id: string) => (await call("POST", `/billing/wallet/top-ups/${id}/check`, adminOf(org))).json<{ paid: boolean }>().paid;
const topUp = async (amountInr: number) => {
  const t = await start(amountInr);
  pay(t.orderId);
  assert.equal(await check(t.id), true);
  return t;
};
const webhook = (orderId: string, secret = SECRET) => {
  const payload = JSON.stringify({ event: "order.paid", payload: { order: { entity: { id: orderId } } } });
  return app.inject({ method: "POST", url: "/billing/razorpay/webhook", headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", secret).update(payload).digest("hex") }, payload });
};
const chat = async () => {
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/messages`, adminOf(org), { message: "Hello" });
  return res.payload.split("\n\n").filter(Boolean).map((f) => JSON.parse(f.replace(/^data: /, "")) as ChatStreamEvent).at(-1)!;
};
const use = (amountUsd: number) =>
  prisma.usageEvent.create({ data: { id: `test:${randomUUID()}`, organizationId: org, kind: "provider", quantity: 1, sourceType: "test", sourceId: "x", amountUsd, occurredAt: new Date() } });

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: fake,
    embedder: { name: "fake", model: "fake-embed", embed: async (texts) => texts.map(() => new Array(1536).fill(0)) },
    logger: false,
    billing: { razorpay, meter: { markup: 0.2, prices: { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: 0.02, emailPerSend: null, smsPerSend: null, ownCallPerMinute: 0.02, ownMessage: 0.002, usdToInr: RATE } } },
  });
  ws = (await call("GET", "/workspaces", adminOf(org))).json<Workspace[]>()[0]!.id;
  await call("GET", "/workspaces", adminOf(other));
  const created = await call("POST", `/workspaces/${ws}/employees`, adminOf(org), { ...defaultEmployeeConfig(), name: "Ava", role: "Support" });
  assert.equal(created.statusCode, 201, created.payload);
  ava = created.json<EmployeeDetail>().id;
});
after(async () => {
  await prisma.walletTopUp.deleteMany({ where: { organizationId: { in: [org, other] } } });
  await deleteOrgs(org, other);
  await app.close();
});

test("GST: halves within the state, integrated otherwise", () => {
  assert.deepEqual(gstOn(500_000, "27", "27"), { cgstPaise: 45_000, sgstPaise: 45_000, igstPaise: 0 });
  assert.deepEqual(gstOn(500_000, "27", "29"), { cgstPaise: 0, sgstPaise: 0, igstPaise: 90_000 });
});

test("an empty wallet refuses AI, then money is added once and only when captured", async () => {
  const refused = await chat();
  assert.equal(refused.type, "error");
  assert.match((refused as { error: string }).error, /wallet is empty/);

  assert.equal((await call("POST", "/billing/wallet/top-ups", memberOf(org), { amountInr: 1000 })).statusCode, 403);
  assert.equal((await call("POST", "/billing/wallet/top-ups", adminOf(org), { amountInr: 499 })).statusCode, 400);
  assert.equal((await call("POST", "/billing/wallet/top-ups", adminOf(org), { amountInr: 1000.5 })).statusCode, 400);

  const t = await start(1000);
  assert.deepEqual([t.totalPaise, t.keyId, orders.get(t.orderId)!.receipt, orders.get(t.orderId)!.capture], [100_000, "rzp_test", t.id, "automatic"]);
  assert.equal(await check(t.id), false, "the browser saying so is not enough");
  pay(t.orderId, { status: "authorized" });
  pay(t.orderId, { status: "failed" });
  pay(t.orderId, { amount: 100 });
  assert.equal(await check(t.id), false, "only the full captured amount counts");
  assert.equal((await call("POST", `/billing/wallet/top-ups/${t.id}/check`, adminOf(other))).statusCode, 404, "another organization's payment");

  pay(t.orderId);
  assert.equal((await webhook(t.orderId, "wrong")).statusCode, 400);
  assert.equal(await balance(), 0, "a forged webhook adds nothing");
  const all = await Promise.all([webhook(t.orderId), webhook(t.orderId), check(t.id)]);
  assert.equal(all[0].statusCode, 200);
  assert.equal(await balance(), 1000, "the webhook twice and the browser at once: added once");
  assert.equal((await webhook("order_unknown")).statusCode, 200);
  assert.equal((await chat()).type, "done");
});

test("usage is taken once, at cost plus the markup in rupees; the balance is the sum of the statement", async () => {
  const before = await balance();
  await use(0.5);
  await Promise.all([overview(), overview(), overview()]);
  const spent = before - (await balance());
  // The chat above: $0.01 a model call plus 20%, at 100 rupees a dollar (its memory extraction may add calls).
  assert.ok(spent >= 50 + 1.2 - 1e-6 && spent < 60, `took ${spent}`);
  const settled = await balance();
  await overview();
  assert.equal(await balance(), settled, "nothing new, nothing taken");
  const { _sum } = await prisma.walletEntry.aggregate({ where: { organizationId: org }, _sum: { amountInr: true } });
  assert.equal(Number(_sum.amountInr), settled);
  const entries = (await call("GET", "/billing/wallet/entries", memberOf(org))).json<WalletEntryPage>().data;
  assert.deepEqual(entries.map((e) => e.kind).sort(), ["topup", "usage"], "a day's usage is one line");
  assert.equal((await call("GET", "/billing/wallet/entries", memberOf(other))).json<WalletEntryPage>().data.length, 0);
  const o = await overview();
  assert.ok(!("markup" in o) && !JSON.stringify(o).includes("costUsd"));
  assert.ok(!o.limits.some((l) => l.key === "aiUsageUsd"), "the balance is the cap on spend");
});

test("a reply on the customer's own key costs the platform fee, except in a call", async () => {
  const message = { organizationId: org, workspaceId: ws, role: "ASSISTANT" as const, content: "x", ownKey: true };
  const ids: string[] = [];
  for (const channel of ["test", "voice"]) {
    const c = await prisma.conversation.create({ data: { organizationId: org, workspaceId: ws, employeeId: ava, channel, title: "x", createdBy: "t", messages: { create: [message] } }, include: { messages: true } });
    ids.push(c.messages[0]!.id);
  }
  const own = await prisma.call.create({ data: { organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND", status: "COMPLETED", from: "+1", to: "+2", greeting: "", connectionId: "own", durationSec: 61, endedAt: new Date(Date.now() - 20 * 60_000) } });
  await overview();
  const amount = async (id: string) => (await prisma.usageEvent.findUniqueOrThrow({ where: { id } })).amountUsd;
  assert.equal(await amount(`conversation_message:${ids[0]}`), 0.002);
  assert.equal(await amount(`conversation_message:${ids[1]}`), null);
  assert.equal(await amount(`call:${own.id}`), 0.04, "2 started minutes, no markup");
});

test("plans: paid from the wallet, upgraded for the difference, renewed, dropped to Pay as you go without money", async () => {
  const choose = (plan: string, headers = adminOf(org)) => call("POST", "/billing/wallet/plan", headers, { plan });
  assert.equal((await choose("starter", memberOf(org))).statusCode, 403);
  const poor = await choose("starter");
  assert.equal(poor.statusCode, 402);
  assert.match(poor.json<{ error: string }>().error, /Add ₹/);

  await topUp(50_000);
  let before = await balance();
  assert.equal((await choose("starter")).statusCode, 200);
  assert.ok(Math.abs(before - (await balance()) - PLANS.starter.monthlyInr) < 0.01);
  assert.equal((await overview()).plan, "starter");

  // Half a month on Starter left: Growth costs its price less half of Starter's.
  const half = 15 * 86_400_000;
  await prisma.billingAccount.update({ where: { organizationId: org }, data: { currentPeriodStart: new Date(Date.now() - half), currentPeriodEnd: new Date(Date.now() + half) } });
  before = await balance();
  assert.equal((await choose("growth")).statusCode, 200);
  assert.ok(Math.abs(before - (await balance()) - (PLANS.growth.monthlyInr - PLANS.starter.monthlyInr / 2)) < 1);

  // Down: at the end of the month, and it can be undone.
  await choose("free");
  assert.deepEqual([(await overview()).plan, (await overview()).wallet!.nextPlan], ["growth", "free"]);
  await choose("growth");
  assert.equal((await overview()).wallet!.nextPlan, null);

  // Renewal: two sweeps at once charge one month.
  const ended = new Date(Date.now() - 60_000);
  await prisma.billingAccount.update({ where: { organizationId: org }, data: { currentPeriodEnd: ended } });
  before = await balance();
  await Promise.all([wallet().sweep(new Date(), org), wallet().sweep(new Date(), org)]);
  assert.ok(Math.abs(before - (await balance()) - PLANS.growth.monthlyInr) < 0.01, "one month, once");
  assert.equal((await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: org } })).currentPeriodStart!.getTime(), ended.getTime());

  // Too little money: Pay as you go, with nothing taken.
  await prisma.billingAccount.update({ where: { organizationId: org }, data: { currentPeriodEnd: ended } });
  before = await balance();
  assert.ok(before < PLANS.growth.monthlyInr);
  await wallet().sweep(new Date(), org);
  assert.deepEqual([(await overview()).plan, await balance()], ["free", before]);
});

test("a lost webhook is found by the sweep", async () => {
  const t = await start(600);
  pay(t.orderId);
  await prisma.walletTopUp.update({ where: { id: t.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
  const before = await balance();
  await wallet().sweep(new Date(), org);
  assert.equal(await balance(), before + 600);
});

test("GST needs billing details, is charged on top, and the receipt keeps both parties; numbers follow on", async () => {
  tax = { name: "Avodah", address: "1 Road, Mumbai", state: "27", gstin: "27AAPFU0939F1ZV" };
  const w = wallet();
  await assert.rejects(w.startTopUp(org, "u", 1000), /billing details/);
  const bad = await call("PUT", "/billing/wallet/details", adminOf(org), { name: "Buyer", address: "2 Road, Pune", state: "27", gstin: "29AAPFU0939F1ZV" });
  assert.equal(bad.statusCode, 400, "a GSTIN of another state");
  assert.equal((await call("PUT", "/billing/wallet/details", adminOf(org), { name: "Buyer", address: "2 Road, Pune", state: "27", gstin: null })).statusCode, 200);
  const before = await balance();
  const t = await w.startTopUp(org, "u", 1000);
  assert.equal(t.totalPaise, 118_000);
  pay(t.orderId);
  assert.equal(await w.checkTopUp({ id: t.id, organizationId: org }), true);
  assert.equal(await balance(), before + 1000, "the tax is not wallet money");
  assert.equal((await call("GET", "/billing/wallet/receipts", memberOf(org))).statusCode, 403);
  const receipts = (await call("GET", "/billing/wallet/receipts", adminOf(org))).json<TopUpRecord[]>();
  const r = receipts[0]!;
  assert.deepEqual([r.tax, r.supplier?.gstin, r.customer?.name], [{ cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0 }, "27AAPFU0939F1ZV", "Buyer"]);
  assert.match(r.receiptNumber!, /^R\d{4}-\d{6}$/);
  assert.equal(new Set(receipts.map((x) => x.receiptNumber)).size, receipts.length);
  assert.equal(receipts.at(-1)!.tax, null, "earlier receipts keep having none");
  tax = null;
});

test("running low emails the admins once; at zero a call is refused and one in progress is not asked", async () => {
  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, name: "Boss", email: `${userId}@example.com`, emailVerified: true } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: org, userId, role: "owner" } });
  try {
    mails.length = 0;
    await use((await balance()) / RATE + 1);
    const w = wallet();
    assert.ok((await w.settle(org)) < 0);
    await use(0.01);
    await w.settle(org);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(mails.map((m) => m.to), [`${userId}@example.com`]);
    assert.match(mails[0]!.subject, /empty/);
    assert.match((await chat() as { error: string }).error, /wallet is empty/);
  } finally {
    await prisma.user.delete({ where: { id: userId } });
  }
});
