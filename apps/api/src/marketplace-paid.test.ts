// Paid marketplace listings: the buyer's wallet pays at install, the seller's wallet gets the price less the platform's
// share, monthly ones renew from the wallet or pause the employee until paid. Needs the database from .env.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { InstalledTemplate, MarketplaceVersionInput, PublisherListing, Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { razorpayClient } from "./billing/razorpay.ts";
import { MARKETPLACE_CUT, walletService } from "./billing/wallet.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const seller = newOrg();
const buyer = newOrg();
const razorpay = { keyId: "rzp_test", keySecret: "secret", webhookSecret: "s", fetch: (async () => Response.json({ items: [] })) as typeof fetch };
const mails: string[] = [];

let app: Awaited<ReturnType<typeof buildApp>>;
let wsBuyer: string;
let wsSeller: string;
const wallet = () =>
  walletService({
    razorpay: razorpayClient(razorpay),
    usdToInr: () => 100,
    tax: () => null,
    mail: () => ({ sender: { send: async (m: { subject: string }) => (mails.push(m.subject), { id: "m" }) } as never, from: "a@example.com", name: "fake", cost: null }),
    dashboardOrigin: "https://app.test",
    log: app.log,
  });

type H = Record<string, string>;
const call = (method: "GET" | "POST" | "PATCH", url: string, headers: H, payload?: object) => app.inject({ method, url, headers, ...(payload && { payload }) });
const manifest = (over: Partial<MarketplaceVersionInput> = {}): MarketplaceVersionInput => ({
  name: "Paid receptionist",
  description: "Answers clinic questions.",
  category: "scheduling",
  industry: "healthcare",
  version: "1.0.0",
  capabilities: ["Answers FAQs"],
  requiredIntegrations: ["llm"],
  requiredPermissions: [],
  configSchema: [],
  documentation: "# Setup",
  template: { role: "Receptionist", systemInstructions: "You answer the phone.", language: "en", avatar: "calendar" },
  pricing: { model: "monthly", amount: 50_000, currency: "inr" },
  ...over,
});
const balance = async (organizationId: string) => Number((await prisma.billingAccount.findUnique({ where: { organizationId } }))?.balanceInr ?? 0);
const setBalance = (organizationId: string, balanceInr: number) =>
  prisma.billingAccount.upsert({ where: { organizationId }, create: { organizationId, balanceInr, walletStartedAt: new Date() }, update: { balanceInr } });

/** A listing the platform approved, without going through review (marketplace.test.ts covers that). */
async function approved(over: Partial<MarketplaceVersionInput> = {}) {
  const res = await call("POST", "/marketplace/publisher/listings", adminOf(seller), manifest(over));
  assert.equal(res.statusCode, 201, res.payload);
  const v = res.json<PublisherListing>().versions[0]!;
  await prisma.marketplaceVersion.update({ where: { id: v.id }, data: { status: "APPROVED" } });
  return v.id;
}
const install = (versionId: string, org = buyer, ws = wsBuyer) =>
  call("POST", `/workspaces/${ws}/marketplace/installs`, adminOf(org), { versionId, config: {}, approvedTools: [], acceptTerms: true });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, logger: false, marketplace: { monetization: true }, billing: { razorpay, meter: { markup: 0.2, prices: { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: null, emailPerSend: null, smsPerSend: null, usdToInr: 100 } } } });
  wsBuyer = (await call("GET", "/workspaces", adminOf(buyer))).json<Workspace[]>()[0]!.id;
  wsSeller = (await call("GET", "/workspaces", adminOf(seller))).json<Workspace[]>()[0]!.id;
});
after(async () => {
  const users = await prisma.member.findMany({ where: { organizationId: buyer }, select: { userId: true } });
  await deleteOrgs(seller, buyer);
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.userId) } } });
  await app.close();
});

test("paid listings are priced in rupees or dollars", async () => {
  const res = await call("POST", "/marketplace/publisher/listings", adminOf(seller), manifest({ name: "Euro one", pricing: { model: "one_time", amount: 900, currency: "eur" } }));
  assert.equal(res.statusCode, 400);
});

test("install takes the price from the buyer and gives the seller its share; too little money installs nothing", async () => {
  const versionId = await approved();
  await setBalance(buyer, 300);
  const employeesBefore = await prisma.aiEmployee.count({ where: { organizationId: buyer } });
  const poor = await install(versionId);
  assert.equal(poor.statusCode, 402, poor.payload);
  assert.match(poor.json<{ error: string }>().error, /Add ₹/);
  assert.equal(await prisma.aiEmployee.count({ where: { organizationId: buyer } }), employeesBefore, "no employee left behind");

  await setBalance(buyer, 1_000);
  const sellerBefore = await balance(seller);
  const res = await install(versionId);
  assert.equal(res.statusCode, 201, res.payload);
  const done = res.json<InstalledTemplate>();
  assert.equal(done.payment?.model, "monthly");
  assert.equal(done.payment?.priceInr, 500);
  assert.equal(await balance(buyer), 500);
  assert.equal(await balance(seller), sellerBefore + 500 * (1 - MARKETPLACE_CUT));
  const kinds = (await prisma.walletEntry.findMany({ where: { organizationId: { in: [buyer, seller] }, kind: { in: ["market", "sale"] } } })).map((e) => e.kind).sort();
  assert.deepEqual(kinds, ["market", "sale"]);
});

test("a monthly listing renews once from the wallet, pauses the employee without money, and starts it again when paid", async () => {
  const versionId = await approved({ name: "Monthly helper" });
  await setBalance(buyer, 600);
  const res = await install(versionId);
  assert.equal(res.statusCode, 201, res.payload);
  const { id, employeeId } = res.json<InstalledTemplate>();
  const version = await prisma.aiEmployeeVersion.findFirstOrThrow({ where: { employeeId }, orderBy: { number: "desc" } });
  await prisma.aiEmployee.update({ where: { id: employeeId }, data: { status: "ACTIVE", publishedVersionId: version.id } });
  const due = () => prisma.marketplaceInstall.update({ where: { id }, data: { paidUntil: new Date(Date.now() - 60_000) } });

  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, name: "Boss", email: `${userId}@example.com`, emailVerified: true } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: buyer, userId, role: "owner" } });

  // ₹100 left: the month cannot be paid, so the employee pauses and the admins hear once.
  await due();
  await wallet().sweep(new Date(), buyer);
  await wallet().sweep(new Date(), buyer);
  assert.equal((await prisma.aiEmployee.findUniqueOrThrow({ where: { id: employeeId } })).status, "PAUSED");
  assert.equal(mails.filter((m) => m.includes("Monthly helper")).length, 1);
  assert.equal(await balance(buyer), 100);
  const restart = await call("PATCH", `/workspaces/${wsBuyer}/employees/${employeeId}/status`, adminOf(buyer), { status: "ACTIVE" });
  assert.equal(restart.statusCode, 402, restart.payload);

  // Money added: two sweeps at once charge one month and start the employee again.
  await setBalance(buyer, 1_000);
  await Promise.all([wallet().sweep(new Date(), buyer), wallet().sweep(new Date(), buyer)]);
  assert.equal(await balance(buyer), 500);
  assert.equal((await prisma.aiEmployee.findUniqueOrThrow({ where: { id: employeeId } })).status, "ACTIVE");
  const row = await prisma.marketplaceInstall.findUniqueOrThrow({ where: { id } });
  assert.equal(row.lapsedAt, null);
  assert.ok(row.paidUntil! > new Date(Date.now() + 27 * 86_400_000));
});

test("a publisher installs its own paid listing for nothing", async () => {
  const versionId = await approved({ name: "Own one", pricing: { model: "one_time", amount: 10_000, currency: "usd" } });
  await setBalance(seller, 0);
  const res = await install(versionId, seller, wsSeller);
  assert.equal(res.statusCode, 201, res.payload);
  assert.equal(res.json<InstalledTemplate>().payment, null);
  assert.equal(await balance(seller), 0);
});
