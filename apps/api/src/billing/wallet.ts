// The prepaid wallet, in rupees: money comes in through Razorpay; usage and plan fees go out.
//
// Every change takes the BillingAccount row's lock, then writes a WalletEntry and the balance in one transaction, so the
// balance is always the sum of the entries and two API processes never charge the same thing twice:
//   topup     once per WalletTopUp, when Razorpay says its order's payment is captured (webhook, browser and sweep all ask it)
//   usage     UsageEvent rows not settled yet, each stamped with the entry that paid for it
//   plan_fee  when a plan is chosen, and at each renewal
//   market    a paid marketplace listing, at install and each month for monthly ones; the seller's wallet gets
//             the price less MARKETPLACE_CUT as a `sale` entry in the same transaction
// The sweep also adds money by itself where a customer allowed it, and writes each month's GST invoice.
// Calls in progress finish, so the balance can go a little below zero; the next top-up covers it.
import { randomUUID } from "node:crypto";
import { Prisma, prisma } from "@workforce/database";
import {
  AUTO_TOP_UP_LIMIT_PAISE,
  billingDetailsSchema,
  gstOn,
  PLANS,
  type AutoTopUpMethod,
  type BillingDetails,
  type PlanId,
  type PlatformTax,
  type TopUpOrder,
  type TopUpRecord,
  type WalletInvoiceRecord,
  type WalletEntryKind,
  type WalletOverview,
} from "@workforce/shared";
import type { FastifyBaseLogger } from "fastify";
import { httpError } from "../auth.ts";
import { walletEmail } from "../email-templates.ts";
import type { PlatformMail } from "../platform/defaults.ts";
import { RazorpayError, type Razorpay } from "./razorpay.ts";

export const WALLET_EMPTY = "The wallet is empty. An admin can add money in Billing.";
/** Admins are warned when this share of the last top-up is left. */
const LOW_SHARE = 0.2;
const REMIND_BEFORE_MS = 3 * 86_400_000;
/** Banks answer an automatic payment within two days; later than this it is given up. */
const AUTO_AT_MOST_MS = 5 * 86_400_000;
const INDIA_MS = 5.5 * 3_600_000;
/** The platform's share of a paid marketplace listing (owner's decision, 2026-12-18). */
export const MARKETPLACE_CUT = 0.2;

/** BillingAccount.autoTopUp: the mandate and when to use it. */
type AutoTopUp = { customerId: string; tokenId: string; method: AutoTopUpMethod; email: string; contact: string; thresholdInr: number; amountInr: number; failed?: string };
/** WalletTopUp.autoSetup: the same before the bank gave its token. */
type AutoSetup = Omit<AutoTopUp, "tokenId" | "failed">;

type Tx = Prisma.TransactionClient;
type Account = Prisma.BillingAccountGetPayload<object>;
export type WalletDeps = {
  razorpay: Razorpay;
  usdToInr: () => number;
  /** Our GST registration; null: no GST is added. */
  tax: () => PlatformTax | null;
  mail: () => PlatformMail | null;
  dashboardOrigin: string;
  log: FastifyBaseLogger;
};

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const planOf = (a: Account): PlanId => (a.plan in PLANS ? (a.plan as PlanId) : "free");
export const monthAfter = (d: Date) => {
  const next = new Date(d);
  next.setUTCMonth(next.getUTCMonth() + 1);
  // The 31st of a shorter month is its last day, not the 1st of the one after.
  if (next.getUTCDate() !== d.getUTCDate()) next.setUTCDate(0);
  return next;
};
/** The Indian financial year of a moment, e.g. "2627" for April 2026 to March 2027. */
const financialYear = (at: Date) => {
  const india = new Date(at.getTime() + INDIA_MS);
  const start = (india.getUTCFullYear() - (india.getUTCMonth() < 3 ? 1 : 0)) % 100;
  return `${String(start).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
};

/** The first moment of the Indian month `at` is in, or of one `add` months later. */
const indianMonth = (at: Date, add = 0) => {
  const india = new Date(at.getTime() + INDIA_MS);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth() + add, 1) - INDIA_MS);
};
const indianDay = (at: Date) => new Date(at.getTime() + INDIA_MS).toISOString().slice(0, 10);

export type Wallet = ReturnType<typeof walletService>;

export function walletService(deps: WalletDeps) {
  const { razorpay, log } = deps;

  /** The account, locked until the transaction ends. A wallet starts the first time it is asked about. */
  async function locked(tx: Tx, organizationId: string): Promise<Account> {
    await tx.billingAccount.createMany({ data: [{ organizationId }], skipDuplicates: true });
    await tx.$queryRaw`SELECT 1 FROM "BillingAccount" WHERE "organizationId" = ${organizationId} FOR UPDATE`;
    const a = await tx.billingAccount.findUniqueOrThrow({ where: { organizationId } });
    return a.walletStartedAt ? a : tx.billingAccount.update({ where: { organizationId }, data: { walletStartedAt: new Date() } });
  }

  /** Adds (or with a minus takes) money; an id that exists already grows. Only under `locked`. Returns the new balance. */
  async function move(tx: Tx, organizationId: string, id: string, kind: WalletEntryKind, amountInr: number, description: string, createdAt = new Date()) {
    const amount = new Prisma.Decimal(amountInr.toFixed(4));
    await tx.walletEntry.upsert({ where: { id }, create: { id, organizationId, kind, amountInr: amount, description, createdAt }, update: { amountInr: { increment: amount } } });
    const { balanceInr } = await tx.billingAccount.update({ where: { organizationId }, data: { balanceInr: { increment: amount } } });
    return Number(balanceInr);
  }

  /** Below this the admins are emailed. */
  async function lowMark(db: Tx, organizationId: string) {
    const last = await db.walletTopUp.findFirst({ where: { organizationId, status: "PAID" }, orderBy: { paidAt: "desc" }, select: { amountPaise: true } });
    return last ? (last.amountPaise / 100) * LOW_SHARE : 0;
  }

  async function tellAdmins(organizationId: string, subject: string, lead: string) {
    const mail = deps.mail();
    if (!mail) return log.warn({ organizationId, subject }, "No email provider: the wallet notice was not sent");
    const admins = await prisma.member.findMany({ where: { organizationId, role: { in: ["owner", "admin"] } }, select: { user: { select: { email: true } } } });
    const { text, html } = walletEmail({ subject, lead, url: `${deps.dashboardOrigin}/billing` });
    for (const { user } of admins)
      await mail.sender.send({ address: mail.from, to: user.email, subject, text, html }).catch((err: unknown) => log.error({ err, organizationId }, "A wallet notice could not be emailed"));
  }

  /** Takes the metered usage not paid for yet out of the wallet. Returns the balance. */
  async function settle(organizationId: string): Promise<number> {
    const { balance, low } = await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      // One entry per Indian day, so each belongs to one month's tax invoice.
      const now = new Date();
      const id = `usage:${organizationId}:${indianDay(now)}`;
      const [row] = await tx.$queryRaw<{ usd: number }[]>`
        WITH taken AS (
          UPDATE "UsageEvent" SET "walletEntryId" = ${id}
          WHERE "organizationId" = ${organizationId} AND "walletEntryId" IS NULL AND "occurredAt" >= ${a.walletStartedAt}
          RETURNING "amountUsd")
        SELECT coalesce(sum("amountUsd"), 0)::float8 AS usd FROM taken`;
      const inr = (row?.usd ?? 0) * deps.usdToInr();
      const balance = inr > 0 ? await move(tx, organizationId, id, "usage", -inr, "AI, calls and messages", now) : Number(a.balanceInr);
      // Recorded for the wallet.empty webhook whatever happens to the email below.
      if (inr > 0 && balance <= 0 && !a.walletEmptyAt) await tx.billingAccount.update({ where: { organizationId }, data: { walletEmptyAt: now } });
      const auto = a.autoTopUp as AutoTopUp | null;
      // Money comes by itself: no need to worry anyone before zero.
      if (auto && !auto.failed && balance > 0) return { balance, low: false };
      if (inr <= 0 || a.lowBalanceSentAt || balance >= (await lowMark(tx, organizationId))) return { balance, low: false };
      await tx.billingAccount.update({ where: { organizationId }, data: { lowBalanceSentAt: new Date() } });
      return { balance, low: true };
    });
    if (low)
      void tellAdmins(
        organizationId,
        balance > 0 ? `Your wallet is low: ${rupees(balance)} left` : "Your wallet is empty",
        balance > 0 ? "When it reaches zero, your AI employees stop answering and new calls stop. Add money to keep them working." : "Your AI employees have stopped answering and new calls are refused. Add money to start them again.",
      ).catch((err: unknown) => log.error({ err }, "A wallet notice failed"));
    return balance;
  }

  /** The balance as last settled, without metering first: cheap enough for every model call. */
  async function balance(organizationId: string) {
    const a = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { balanceInr: true, walletStartedAt: true } });
    return a?.walletStartedAt ? Number(a.balanceInr) : settle(organizationId);
  }

  // ---- Money in ----

  /** A top-up's amounts and parties, with the GST as it is now. */
  function priced(details: unknown, amountInr: number) {
    const supplier = deps.tax();
    const customer = billingDetailsSchema.safeParse(details).data ?? null;
    if (supplier && !customer) throw httpError(409, "Save your billing details first: GST depends on your state");
    const amountPaise = amountInr * 100;
    const tax = supplier && customer ? gstOn(amountPaise, supplier.state, customer.state) : { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    const totalPaise = amountPaise + tax.cgstPaise + tax.sgstPaise + tax.igstPaise;
    return { amountPaise, ...tax, totalPaise, ...(supplier && { supplier }), ...(customer && { customer }) };
  }

  /** `auto`: this payment also gives permission for automatic ones of the same amount. */
  async function startTopUp(organizationId: string, userId: string, amountInr: number, auto?: { thresholdInr: number; method: AutoTopUpMethod; contact: string }): Promise<TopUpOrder> {
    const account = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { details: true } });
    const data = priced(account?.details, amountInr);
    const { totalPaise } = data;
    try {
      let setup: AutoSetup | undefined;
      if (auto) {
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
        if (!user) throw httpError(409, "Your account has no email address, which the bank needs");
        const { id: customerId } = await razorpay.customer({ email: user.email, contact: auto.contact, name: user.name });
        setup = { customerId, method: auto.method, email: user.email, contact: auto.contact, thresholdInr: auto.thresholdInr, amountInr };
      }
      const topUp = await prisma.walletTopUp.create({ data: { organizationId, createdBy: userId, ...data, ...(setup && { autoSetup: setup }) } });
      if (setup) {
        const { customerId, method } = setup;
        const order = await razorpay.createMandateOrder({ amountPaise: totalPaise, receipt: topUp.id, customerId, method, maxPaise: AUTO_TOP_UP_LIMIT_PAISE });
        await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { orderId: order.id } });
        return { id: topUp.id, orderId: order.id, keyId: razorpay.keyId, totalPaise, mandate: { customerId, method } };
      }
      const order = await razorpay.createOrder({ amountPaise: totalPaise, receipt: topUp.id, notes: { topUpId: topUp.id } });
      await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { orderId: order.id } });
      return { id: topUp.id, orderId: order.id, keyId: razorpay.keyId, totalPaise };
    } catch (err) {
      if (err instanceof RazorpayError) throw httpError(502, err.message);
      throw err;
    }
  }

  /** Asks Razorpay whether the order is paid and, the first time it is, adds the money. Returns whether it is paid. */
  async function checkTopUp(where: { id: string; organizationId: string } | { orderId: string }): Promise<boolean> {
    const topUp = await prisma.walletTopUp.findFirst({ where });
    if (!topUp) throw httpError(404, "Payment not found");
    if (topUp.status === "PAID") return true;
    if (!topUp.orderId) return false;
    let payments;
    try {
      payments = await razorpay.payments(topUp.orderId);
    } catch (err) {
      if (err instanceof RazorpayError) throw httpError(502, err.message);
      throw err;
    }
    const payment = payments.find((p) => p.status === "captured" && p.currency === "INR" && p.amount === topUp.totalPaise);
    const { organizationId } = topUp;
    if (!payment) {
      const refused = payments.length > 0 && payments.every((p) => p.status === "failed");
      if (topUp.automatic && topUp.status === "CREATED" && (refused || topUp.createdAt.getTime() < Date.now() - AUTO_AT_MOST_MS))
        await autoFailed(organizationId, topUp.id, payments.at(-1)?.error_description || "The bank did not make the payment");
      return false;
    }
    // The organization was deleted while paying: kept for a person to refund.
    if (!(await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } }))) {
      log.error({ topUpId: topUp.id, paymentId: payment.id }, "A wallet payment arrived for a deleted organization");
      return false;
    }
    const setup = topUp.autoSetup as AutoSetup | null;
    let tokenId: string | null | undefined;
    if (setup) {
      tokenId = payment.token_id ?? (await razorpay.payment(payment.id)).token_id;
      if (!tokenId) log.warn({ topUpId: topUp.id }, "A payment that should allow automatic top-ups came without a token");
    }
    const replaced = await prisma.$transaction(async (tx) => {
      const account = await locked(tx, organizationId);
      const paidAt = new Date();
      const { count } = await tx.walletTopUp.updateMany({ where: { id: topUp.id, status: { not: "PAID" } }, data: { status: "PAID", paymentId: payment.id, paidAt } });
      if (count === 0) return null;
      const prefix = `R${financialYear(paidAt)}-`;
      await numbering(tx);
      const last = await tx.walletTopUp.findFirst({ where: { receiptNumber: { startsWith: prefix } }, orderBy: { receiptNumber: "desc" }, select: { receiptNumber: true } });
      const receiptNumber = after(prefix, last?.receiptNumber);
      await tx.walletTopUp.update({ where: { id: topUp.id }, data: { receiptNumber } });
      await move(tx, organizationId, `topup:${topUp.id}`, "topup", topUp.amountPaise / 100, `Receipt ${receiptNumber}`);
      const auto = setup && tokenId ? { ...setup, tokenId } : null;
      await tx.billingAccount.update({ where: { organizationId }, data: { lowBalanceSentAt: null, walletEmptyAt: null, ...(auto && { autoTopUp: auto }) } });
      return auto && (account.autoTopUp as AutoTopUp | null);
    });
    if (replaced) await endMandate(replaced);
    return true;
  }

  /** One number at a time, so a series has no gaps and no repeats. */
  const numbering = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('wallet-receipt'))`;
  const after = (prefix: string, last: string | null | undefined) => `${prefix}${String(Number(last?.slice(prefix.length) ?? 0) + 1).padStart(6, "0")}`;

  // ---- Automatic top-ups ----

  /** We never use it again from here on, so a failure at Razorpay is only logged. */
  const endMandate = (auto: AutoTopUp) =>
    razorpay.endMandate(auto).catch((err: unknown) => log.warn({ err, customerId: auto.customerId, tokenId: auto.tokenId }, "A mandate could not be ended at Razorpay"));

  /** Stops automatic top-ups until an admin saves them again, and tells the admins once. */
  async function autoFailed(organizationId: string, topUpId: string | null, reason: string) {
    const told = await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      if (topUpId && (await tx.walletTopUp.updateMany({ where: { id: topUpId, status: "CREATED" }, data: { status: "FAILED" } })).count === 0) return false;
      const auto = a.autoTopUp as AutoTopUp | null;
      if (!auto || auto.failed) return false;
      await tx.billingAccount.update({ where: { organizationId }, data: { autoTopUp: { ...auto, failed: reason } } });
      return true;
    });
    if (told) await tellAdmins(organizationId, "Automatic top-up did not work", `${reason.replace(/\.$/, "")}. Automatic top-ups are stopped. Add money by hand, then open Automatic top-up in Billing and save it to try again.`);
  }

  /** Takes money with the mandate when the balance is under the mark. One payment at a time. */
  async function autoTopUp(organizationId: string) {
    const account = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { autoTopUp: true, details: true } });
    if (!account?.autoTopUp) return;
    if (deps.tax() && !account.details) return autoFailed(organizationId, null, "GST now applies, and your billing details are missing");
    const started = await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      const auto = a.autoTopUp as AutoTopUp | null;
      if (!auto || auto.failed || Number(a.balanceInr) >= auto.thresholdInr) return null;
      if (await tx.walletTopUp.findFirst({ where: { organizationId, automatic: true, status: "CREATED" }, select: { id: true } })) return null;
      return { auto, topUp: await tx.walletTopUp.create({ data: { organizationId, createdBy: "automatic", automatic: true, ...priced(a.details, auto.amountInr) } }) };
    });
    if (!started) return;
    const { auto, topUp } = started;
    let orderId: string | null = null;
    try {
      orderId = (await razorpay.createChargeOrder({ amountPaise: topUp.totalPaise, receipt: topUp.id })).id;
      await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { orderId } });
      await razorpay.charge({ ...auto, orderId, amountPaise: topUp.totalPaise });
    } catch (err) {
      if (err instanceof RazorpayError && err.refused) return autoFailed(organizationId, topUp.id, err.message);
      // Without an order nothing can have been taken: the next sweep tries again. With one it may have been, so it is waited for.
      if (!orderId) await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { status: "FAILED" } });
      throw err;
    }
  }

  /** New amounts for the mandate there is; also tries again after a failure. */
  async function saveAuto(organizationId: string, { thresholdInr, amountInr }: { thresholdInr: number; amountInr: number }) {
    await prisma.$transaction(async (tx) => {
      const now = (await locked(tx, organizationId)).autoTopUp as AutoTopUp | null;
      if (!now) throw httpError(409, "Automatic top-up is not set up");
      const { customerId, tokenId, method, email, contact } = now;
      await tx.billingAccount.update({ where: { organizationId }, data: { autoTopUp: { customerId, tokenId, method, email, contact, thresholdInr, amountInr } } });
    });
  }

  async function stopAuto(organizationId: string) {
    const auto = await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      await tx.billingAccount.update({ where: { organizationId }, data: { autoTopUp: Prisma.DbNull } });
      return a.autoTopUp as AutoTopUp | null;
    });
    if (auto) await endMandate(auto);
  }

  // ---- The monthly tax invoice ----

  /**
   * Invoices the months that are over. Money is used in the order it was added, so each rupee used belongs to one top-up and
   * carries its share of that top-up's GST. Money added without GST is not invoiced.
   */
  async function invoice(organizationId: string, now: Date) {
    const current = indianMonth(now);
    const due = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { invoicedUntil: true, walletStartedAt: true } });
    if (!due?.walletStartedAt || (due.invoicedUntil ?? indianMonth(due.walletStartedAt)) >= current) return;
    await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      const topUps = await tx.walletTopUp.findMany({ where: { organizationId, status: "PAID" }, orderBy: [{ paidAt: "asc" }, { id: "asc" }] });
      const spent = topUps.some((t) => t.supplier) ? await tx.walletEntry.findMany({ where: { organizationId, amountInr: { lt: 0 } }, select: { amountInr: true, createdAt: true } }) : [];
      /** How much of the money added before `at` was used by then, in paise. What a wallet below zero owes waits for the next top-up. */
      const usedBy = (at: Date) =>
        Math.min(
          Math.round(spent.reduce((s, e) => (e.createdAt < at ? s - Number(e.amountInr) * 100 : s), 0)),
          topUps.reduce((s, t) => (t.paidAt! < at ? s + t.amountPaise : s), 0),
        );
      for (let month = a.invoicedUntil ?? indianMonth(a.walletStartedAt!); month < current; month = indianMonth(month, 1)) {
        const [from, to] = [usedBy(month), usedBy(indianMonth(month, 1))];
        type Draft = { supplier: PlatformTax; customer: BillingDetails; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; vouchers: WalletInvoiceRecord["vouchers"] };
        const drafts = new Map<string, Draft>();
        let start = 0;
        for (const t of topUps) {
          const [first, last] = [Math.max(from - start, 0), Math.min(to - start, t.amountPaise)];
          start += t.amountPaise;
          if (last <= first || !t.supplier || !t.customer) continue;
          const supplier = t.supplier as PlatformTax;
          const customer = t.customer as BillingDetails;
          // Rounded as a running total, so a top-up's parts add up to its tax exactly.
          const share = (tax: number) => Math.round((tax * last) / t.amountPaise) - Math.round((tax * first) / t.amountPaise);
          const key = [supplier.gstin, customer.gstin, customer.state].join();
          const d = drafts.get(key);
          drafts.set(key, {
            supplier,
            customer,
            taxablePaise: (d?.taxablePaise ?? 0) + last - first,
            cgstPaise: (d?.cgstPaise ?? 0) + share(t.cgstPaise),
            sgstPaise: (d?.sgstPaise ?? 0) + share(t.sgstPaise),
            igstPaise: (d?.igstPaise ?? 0) + share(t.igstPaise),
            vouchers: [...(d?.vouchers ?? []), { receiptNumber: t.receiptNumber ?? "", amountPaise: last - first }],
          });
        }
        if (drafts.size > 0) await numbering(tx);
        for (const [n, draft] of [...drafts.values()].entries()) {
          const prefix = `T${financialYear(now)}-`;
          const last = await tx.walletInvoice.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: "desc" }, select: { number: true } });
          await tx.walletInvoice.create({ data: { ...draft, organizationId, month, id: `${organizationId}:${indianDay(month).slice(0, 7)}:${n + 1}`, number: after(prefix, last?.number), createdAt: now } });
        }
      }
      await tx.billingAccount.update({ where: { organizationId }, data: { invoicedUntil: current } });
    });
  }

  async function invoices(organizationId: string): Promise<WalletInvoiceRecord[]> {
    const rows = await prisma.walletInvoice.findMany({ where: { organizationId }, orderBy: [{ month: "desc" }, { number: "desc" }], take: 100 });
    return rows.map((i) => ({
      id: i.id,
      number: i.number,
      month: i.month.toISOString(),
      supplier: i.supplier as PlatformTax,
      customer: i.customer as BillingDetails,
      taxablePaise: i.taxablePaise,
      tax: { cgstPaise: i.cgstPaise, sgstPaise: i.sgstPaise, igstPaise: i.igstPaise },
      vouchers: i.vouchers as WalletInvoiceRecord["vouchers"],
      createdAt: i.createdAt.toISOString(),
    }));
  }

  // ---- Plans ----

  /**
   * A higher plan starts at once: its fee less the unused part of the current month's. A lower one, Pay as you go included,
   * starts when the month ends. The current plan again undoes that.
   */
  async function choosePlan(organizationId: string, plan: PlanId) {
    await settle(organizationId);
    await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      const current = planOf(a);
      const now = new Date();
      if (PLANS[plan].monthlyInr <= PLANS[current].monthlyInr) {
        await tx.billingAccount.update({ where: { organizationId }, data: { nextPlan: plan === current ? null : plan } });
        return;
      }
      const { currentPeriodStart: start, currentPeriodEnd: end } = a;
      const unused = start && end && end > now ? (PLANS[current].monthlyInr * (end.getTime() - now.getTime())) / (end.getTime() - start.getTime()) : 0;
      const fee = Math.round((PLANS[plan].monthlyInr - unused) * 100) / 100;
      const missing = fee - Number(a.balanceInr);
      if (missing > 0) throw httpError(402, `${PLANS[plan].name} costs ${rupees(fee)} now. Add ${rupees(Math.ceil(missing))} to the wallet first.`);
      await move(tx, organizationId, `plan_fee:${randomUUID()}`, "plan_fee", -fee, `${PLANS[plan].name} plan${unused > 0 ? `, less the unused part of ${PLANS[current].name}` : ", one month"}`);
      await tx.billingAccount.update({ where: { organizationId }, data: { plan, status: "active", currentPeriodStart: now, currentPeriodEnd: monthAfter(now), nextPlan: null } });
    });
  }

  // ---- Paid marketplace listings ----

  /**
   * Takes a listing's price from the buyer and gives the seller its share, inside the caller's transaction (the install's,
   * so a refused payment leaves no employee). Both wallets locked, lower id first, so two sales the other way never wait on
   * each other. `id` names the period paid for: the same period is never charged twice. Throws 402 when the buyer lacks it.
   */
  async function sale(tx: Tx, input: { id: string; buyerOrgId: string; sellerOrgId: string | null; priceInr: number; name: string }) {
    const { id, buyerOrgId, priceInr, name } = input;
    const { sellerOrgId } = input;
    // A listing bought by its own publisher costs nothing: the money would go round, less our cut.
    if (priceInr <= 0 || sellerOrgId === buyerOrgId) return;
    if (await tx.walletEntry.findUnique({ where: { id: `market:${id}` }, select: { id: true } })) return;
    const ids = [buyerOrgId, ...(sellerOrgId ? [sellerOrgId] : [])].sort();
    const accounts = new Map<string, Account>();
    for (const org of ids) accounts.set(org, await locked(tx, org));
    const missing = priceInr - Number(accounts.get(buyerOrgId)!.balanceInr);
    if (missing > 0) throw httpError(402, `${name} costs ${rupees(priceInr)}. Add ${rupees(Math.ceil(missing))} to the wallet first.`);
    await move(tx, buyerOrgId, `market:${id}`, "market", -priceInr, `Marketplace: ${name}`);
    if (sellerOrgId) await move(tx, sellerOrgId, `sale:${id}`, "sale", Math.round(priceInr * (1 - MARKETPLACE_CUT) * 10_000) / 10_000, `Sold on the marketplace: ${name}, less the ${MARKETPLACE_CUT * 100}% platform share`);
  }

  /**
   * Monthly listings whose month is over: the next one is paid from the wallet, or the employee is paused until it is.
   * A lapsed install keeps being tried, so adding money starts the employee again within a sweep.
   */
  async function renewListings(now: Date, only?: string) {
    const due = await prisma.marketplaceInstall.findMany({
      where: { ...(only && { organizationId: only }), billing: "monthly", paidUntil: { lte: now } },
      select: { id: true, organizationId: true },
      take: 500,
    });
    for (const { id, organizationId } of due)
      await renewListing(id, organizationId, now).catch((err: unknown) => log.error({ err, installId: id }, "A marketplace renewal failed"));
  }

  async function renewListing(id: string, organizationId: string, now: Date) {
    await settle(organizationId);
    const lapsed = await prisma.$transaction(async (tx) => {
      // One renewal at a time per install: a second sweep waits here, then finds the month paid.
      await tx.$queryRaw`SELECT 1 FROM "MarketplaceInstall" WHERE "id" = ${id} FOR UPDATE`;
      const i = await tx.marketplaceInstall.findUnique({
        where: { id },
        include: { listing: { select: { publisherOrgId: true } }, employee: { select: { status: true, publishedVersionId: true } } },
      });
      if (!i?.paidUntil || i.paidUntil > now || !i.priceInr) return null;
      // A month counts from when it is paid, so the months a paused employee did not work are not charged.
      const from = i.lapsedAt ? now : i.paidUntil;
      try {
        await sale(tx, { id: `${id}:${(i.lapsedAt ?? i.paidUntil).toISOString()}`, buyerOrgId: organizationId, sellerOrgId: i.listing?.publisherOrgId ?? null, priceInr: Number(i.priceInr), name: i.listingName });
      } catch (err) {
        if (!(err instanceof Error && "statusCode" in err && err.statusCode === 402)) throw err;
        if (i.lapsedAt) return null;
        const pause = i.employee.status === "ACTIVE";
        if (pause) await tx.aiEmployee.update({ where: { id: i.employeeId }, data: { status: "PAUSED" } });
        await tx.marketplaceInstall.update({ where: { id }, data: { lapsedAt: now, pausedForPayment: pause } });
        return i.listingName;
      }
      if (i.pausedForPayment && i.employee.status === "PAUSED" && i.employee.publishedVersionId)
        await tx.aiEmployee.update({ where: { id: i.employeeId }, data: { status: "ACTIVE" } });
      await tx.marketplaceInstall.update({ where: { id }, data: { paidUntil: monthAfter(from), lapsedAt: null, pausedForPayment: false } });
      return null;
    });
    if (lapsed)
      await tellAdmins(
        organizationId,
        `${lapsed} is paused`,
        `The wallet did not have enough for another month of ${lapsed}, a marketplace template, so its employee has stopped answering. Nothing was deleted. Add money and it starts again within a few minutes.`,
      );
  }

  /** The month is over: the next one is paid from the wallet, or the organization moves to Pay as you go. */
  async function renew(organizationId: string, now: Date) {
    await settle(organizationId);
    const dropped = await prisma.$transaction(async (tx) => {
      const a = await locked(tx, organizationId);
      const ended = a.currentPeriodEnd;
      if (!ended || ended > now) return null;
      const plan = a.nextPlan && a.nextPlan in PLANS ? (a.nextPlan as PlanId) : planOf(a);
      const fee = PLANS[plan].monthlyInr;
      if (plan === "free" || Number(a.balanceInr) < fee) {
        await tx.billingAccount.update({ where: { organizationId }, data: { plan: "free", currentPeriodStart: null, currentPeriodEnd: null, nextPlan: null } });
        return plan === "free" ? null : plan;
      }
      await move(tx, organizationId, `plan_fee:${organizationId}:${ended.toISOString()}`, "plan_fee", -fee, `${PLANS[plan].name} plan, one month`);
      // Months nobody was here to renew are not charged for.
      const start = monthAfter(ended) > now ? ended : now;
      await tx.billingAccount.update({ where: { organizationId }, data: { plan, currentPeriodStart: start, currentPeriodEnd: monthAfter(start), nextPlan: null } });
      return null;
    });
    if (dropped)
      await tellAdmins(
        organizationId,
        `Your ${PLANS[dropped].name} plan has ended`,
        `The wallet did not have the ${rupees(PLANS[dropped].monthlyInr)} for another month, so your organization is now on Pay as you go. Nothing was deleted, and its smaller limits apply. Add money and choose ${PLANS[dropped].name} again to go back.`,
      );
  }

  /** Every few minutes: settles every wallet, tops up where that is automatic, writes tax invoices, renews plans, sends reminders, and finds payments whose webhook never came. */
  async function sweep(now = new Date(), only?: string) {
    const one = async (id: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (err) {
        log.error({ err, id }, "Wallet sweep: one item failed");
      }
    };
    const mine = only ? { organizationId: only } : {};
    const ago = (ms: number) => new Date(now.getTime() - ms);
    // The server stopped between writing the row and asking Razorpay: nothing was taken.
    await prisma.walletTopUp.updateMany({ where: { ...mine, automatic: true, status: "CREATED", orderId: null, createdAt: { lt: ago(10 * 60_000) } }, data: { status: "FAILED" } });
    const unpaid = await prisma.walletTopUp.findMany({
      where: {
        ...mine,
        status: { not: "PAID" },
        orderId: { not: null },
        // Banks take days over an automatic payment, and may try again after a refusal.
        OR: [{ createdAt: { gte: ago(86_400_000), lt: ago(2 * 60_000) } }, { automatic: true, createdAt: { gte: ago(AUTO_AT_MOST_MS + 86_400_000) } }, { automatic: true, status: "CREATED" }],
      },
      select: { id: true, organizationId: true },
      take: 200,
    });
    for (const t of unpaid) await one(t.id, () => checkTopUp(t));
    // shortcut: one wallet after another; settle only those with new usage when there are thousands of organizations
    const accounts = await prisma.billingAccount.findMany({ where: { ...mine, walletStartedAt: { not: null } }, select: { organizationId: true } });
    await one("marketplace", () => renewListings(now, only));
    for (const { organizationId: id } of accounts) {
      await one(id, () => settle(id));
      await one(id, () => autoTopUp(id));
      await one(id, () => invoice(id, now));
    }
    const paid = { ...mine, plan: { not: "free" }, stripeSubscriptionId: null };
    for (const { organizationId: id } of await prisma.billingAccount.findMany({ where: { ...paid, currentPeriodEnd: { lte: now } }, select: { organizationId: true } })) await one(id, () => renew(id, now));
    const ending = await prisma.billingAccount.findMany({ where: { ...paid, currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + REMIND_BEFORE_MS) } } });
    for (const a of ending)
      await one(a.organizationId, async () => {
        const plan = PLANS[(a.nextPlan ?? a.plan) as PlanId];
        if (!plan || Number(a.balanceInr) >= plan.monthlyInr) return;
        const { count } = await prisma.billingAccount.updateMany({
          where: { organizationId: a.organizationId, OR: [{ renewalNoticeFor: null }, { renewalNoticeFor: { not: a.currentPeriodEnd! } }] },
          data: { renewalNoticeFor: a.currentPeriodEnd },
        });
        if (count === 0) return;
        const on = a.currentPeriodEnd!.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
        await tellAdmins(
          a.organizationId,
          `Add money to keep your ${plan.name} plan`,
          `${plan.name} renews on ${on} for ${rupees(plan.monthlyInr)}, and the wallet has ${rupees(Number(a.balanceInr))}. Without enough money your organization moves to Pay as you go.`,
        );
      });
  }

  // ---- What the Billing page shows ----

  async function overview(organizationId: string): Promise<WalletOverview> {
    const balanceInr = await settle(organizationId);
    const a = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId } });
    const tax = deps.tax();
    const auto = a.autoTopUp as AutoTopUp | null;
    const pending = auto !== null && (await prisma.walletTopUp.count({ where: { organizationId, automatic: true, status: "CREATED" } })) > 0;
    return {
      balanceInr,
      low: balanceInr <= 0 || balanceInr < (await lowMark(prisma, organizationId)),
      usdToInr: deps.usdToInr(),
      gst: tax !== null,
      gstState: tax?.state ?? null,
      details: billingDetailsSchema.safeParse(a.details).data ?? null,
      nextPlan: (a.nextPlan as PlanId | null) ?? null,
      // Who pays and the bank's token stay on the server.
      autoTopUp: auto && { method: auto.method, thresholdInr: auto.thresholdInr, amountInr: auto.amountInr, failed: auto.failed ?? null, pending },
    };
  }

  async function receipts(organizationId: string): Promise<TopUpRecord[]> {
    const rows = await prisma.walletTopUp.findMany({ where: { organizationId, status: "PAID" }, orderBy: { paidAt: "desc" }, take: 100 });
    return rows.map((t) => ({
      id: t.id,
      receiptNumber: t.receiptNumber,
      amountPaise: t.amountPaise,
      tax: t.supplier ? { cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, igstPaise: t.igstPaise } : null,
      totalPaise: t.totalPaise,
      paymentId: t.paymentId,
      supplier: t.supplier as PlatformTax | null,
      customer: t.customer as BillingDetails | null,
      paidAt: t.paidAt?.toISOString() ?? null,
    }));
  }

  const saveDetails = (organizationId: string, details: BillingDetails) =>
    prisma.billingAccount.upsert({ where: { organizationId }, create: { organizationId, details }, update: { details } });

  return { settle, balance, sale, renewListings, startTopUp, checkTopUp, choosePlan, sweep, overview, receipts, invoices, saveDetails, saveAuto, stopAuto, verify: razorpay.verify };
}
