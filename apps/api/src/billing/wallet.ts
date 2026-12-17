// The prepaid wallet, in rupees: money comes in through Razorpay; usage and plan fees go out.
//
// Every change takes the BillingAccount row's lock, then writes a WalletEntry and the balance in one transaction, so the
// balance is always the sum of the entries and two API processes never charge the same thing twice:
//   topup     once per WalletTopUp, when Razorpay says its order's payment is captured (webhook, browser and sweep all ask it)
//   usage     UsageEvent rows not settled yet, each stamped with the entry that paid for it
//   plan_fee  when a plan is chosen, and at each renewal
// Calls in progress finish, so the balance can go a little below zero; the next top-up covers it.
import { randomUUID } from "node:crypto";
import { Prisma, prisma } from "@workforce/database";
import {
  billingDetailsSchema,
  gstOn,
  PLANS,
  type BillingDetails,
  type PlanId,
  type PlatformTax,
  type TopUpOrder,
  type TopUpRecord,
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
const monthAfter = (d: Date) => {
  const next = new Date(d);
  next.setUTCMonth(next.getUTCMonth() + 1);
  // The 31st of a shorter month is its last day, not the 1st of the one after.
  if (next.getUTCDate() !== d.getUTCDate()) next.setUTCDate(0);
  return next;
};
/** The Indian financial year of a moment, e.g. "2627" for April 2026 to March 2027. */
const financialYear = (at: Date) => {
  const india = new Date(at.getTime() + 5.5 * 3_600_000);
  const start = (india.getUTCFullYear() - (india.getUTCMonth() < 3 ? 1 : 0)) % 100;
  return `${String(start).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
};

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
  async function move(tx: Tx, organizationId: string, id: string, kind: "topup" | "usage" | "plan_fee", amountInr: number, description: string) {
    const amount = new Prisma.Decimal(amountInr.toFixed(4));
    await tx.walletEntry.upsert({ where: { id }, create: { id, organizationId, kind, amountInr: amount, description }, update: { amountInr: { increment: amount } } });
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
      const id = `usage:${organizationId}:${new Date().toISOString().slice(0, 10)}`;
      const [row] = await tx.$queryRaw<{ usd: number }[]>`
        WITH taken AS (
          UPDATE "UsageEvent" SET "walletEntryId" = ${id}
          WHERE "organizationId" = ${organizationId} AND "walletEntryId" IS NULL AND "occurredAt" >= ${a.walletStartedAt}
          RETURNING "amountUsd")
        SELECT coalesce(sum("amountUsd"), 0)::float8 AS usd FROM taken`;
      const inr = (row?.usd ?? 0) * deps.usdToInr();
      const balance = inr > 0 ? await move(tx, organizationId, id, "usage", -inr, "AI, calls and messages") : Number(a.balanceInr);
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

  async function startTopUp(organizationId: string, userId: string, amountInr: number): Promise<TopUpOrder> {
    const supplier = deps.tax();
    const account = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { details: true } });
    const customer = billingDetailsSchema.safeParse(account?.details).data ?? null;
    if (supplier && !customer) throw httpError(409, "Save your billing details first: GST depends on your state");
    const amountPaise = amountInr * 100;
    const tax = supplier && customer ? gstOn(amountPaise, supplier.state, customer.state) : { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    const totalPaise = amountPaise + tax.cgstPaise + tax.sgstPaise + tax.igstPaise;
    const topUp = await prisma.walletTopUp.create({
      data: { organizationId, createdBy: userId, amountPaise, ...tax, totalPaise, ...(supplier && { supplier }), ...(customer && { customer }) },
    });
    try {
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
    if (!payment) return false;
    const { organizationId } = topUp;
    // The organization was deleted while paying: kept for a person to refund.
    if (!(await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } }))) {
      log.error({ topUpId: topUp.id, paymentId: payment.id }, "A wallet payment arrived for a deleted organization");
      return false;
    }
    await prisma.$transaction(async (tx) => {
      await locked(tx, organizationId);
      const paidAt = new Date();
      const { count } = await tx.walletTopUp.updateMany({ where: { id: topUp.id, status: "CREATED" }, data: { status: "PAID", paymentId: payment.id, paidAt } });
      if (count === 0) return;
      // One receipt at a time, so the numbers have no gaps and no repeats.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('wallet-receipt'))`;
      const prefix = `R${financialYear(paidAt)}-`;
      const last = await tx.walletTopUp.findFirst({ where: { receiptNumber: { startsWith: prefix } }, orderBy: { receiptNumber: "desc" }, select: { receiptNumber: true } });
      const receiptNumber = `${prefix}${String(Number(last?.receiptNumber?.slice(prefix.length) ?? 0) + 1).padStart(6, "0")}`;
      await tx.walletTopUp.update({ where: { id: topUp.id }, data: { receiptNumber } });
      await move(tx, organizationId, `topup:${topUp.id}`, "topup", topUp.amountPaise / 100, `Receipt ${receiptNumber}`);
      await tx.billingAccount.update({ where: { organizationId }, data: { lowBalanceSentAt: null } });
    });
    return true;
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

  /** Every few minutes: settles every wallet, renews plans, sends reminders, and finds payments whose webhook never came. */
  async function sweep(now = new Date(), only?: string) {
    const one = async (id: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (err) {
        log.error({ err, id }, "Wallet sweep: one item failed");
      }
    };
    const mine = only ? { organizationId: only } : {};
    const unpaid = await prisma.walletTopUp.findMany({
      where: { ...mine, status: "CREATED", orderId: { not: null }, createdAt: { gte: new Date(now.getTime() - 86_400_000), lt: new Date(now.getTime() - 2 * 60_000) } },
      select: { id: true, organizationId: true },
      take: 200,
    });
    for (const t of unpaid) await one(t.id, () => checkTopUp(t));
    // shortcut: one wallet after another; settle only those with new usage when there are thousands of organizations
    const accounts = await prisma.billingAccount.findMany({ where: { ...mine, walletStartedAt: { not: null } }, select: { organizationId: true } });
    for (const { organizationId: id } of accounts) await one(id, () => settle(id));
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
    return {
      balanceInr,
      low: balanceInr <= 0 || balanceInr < (await lowMark(prisma, organizationId)),
      usdToInr: deps.usdToInr(),
      gst: tax !== null,
      gstState: tax?.state ?? null,
      details: billingDetailsSchema.safeParse(a.details).data ?? null,
      nextPlan: (a.nextPlan as PlanId | null) ?? null,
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

  return { settle, balance, startTopUp, checkTopUp, choosePlan, sweep, overview, receipts, saveDetails, verify: razorpay.verify };
}
