// WhatsApp insights: counts, rates, top errors and the by-template split, straight from ChannelMessage rows. Needs the database.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { whatsappInsights } from "./whatsapp-insights.ts";
import { deleteOrgs, newOrg } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
const orgC = newOrg();
const T0 = new Date("2026-12-10T10:00:00Z");
const hours = (n: number) => new Date(T0.getTime() + n * 3_600_000);

const row = (organizationId: string, o: Record<string, unknown>) =>
  prisma.channelMessage.create({
    data: { organizationId, workspaceId: "ws1", employeeId: "emp1", channelId: "ch1", channel: "whatsapp", direction: "OUTBOUND", status: "SENT", text: "x", to: "+1555", createdAt: T0, ...o } as never,
  });

before(async () => {
  await prisma.organization.createMany({ data: [orgA, orgB, orgC].map((id) => ({ id, name: id })) });
  await row(orgA, { status: "READ", providerMessageId: "a1", to: "+1001" });
  await row(orgA, { status: "READ", providerMessageId: "a2", to: "+1002" });
  await row(orgA, { status: "DELIVERED", providerMessageId: "a3", to: "+1003" });
  await row(orgA, { status: "FAILED", providerMessageId: "a4", to: "+1004", error: "131026", template: "order_update" });
  await row(orgA, { direction: "INBOUND", status: "RECEIVED", providerMessageId: "r1", from: "+1001", to: "+1000", createdAt: hours(2) });
  await row(orgB, { status: "READ", providerMessageId: "b1" });
});
after(() => deleteOrgs(orgA, orgB, orgC));

test("counts, rates, top errors and templates, tenant-scoped", async () => {
  const r = await whatsappInsights({ organizationId: orgA, workspaceId: "ws1" }, new Date("2026-12-01"), new Date("2026-12-14"));
  assert.equal(r.sent, 4);
  assert.equal(r.read, 2);
  assert.equal(r.delivered, 3);
  assert.equal(r.failed, 1);
  assert.equal(r.replied, 1);
  assert.equal(r.rates.read, 0.5);
  assert.equal(r.rates.replied, 0.25);
  assert.equal(r.topErrors[0]?.error, "131026");
  assert.equal(r.byTemplate.find((t) => t.template === "order_update")?.failed, 1);
  const other = await whatsappInsights({ organizationId: orgA, workspaceId: "ws1" }, new Date("2026-12-01"), new Date("2026-12-14"), "nobody");
  assert.equal(other.sent, 0);
});

test("a reply to a message that never left is not counted, so the rate stays at most 1", async () => {
  await row(orgC, { status: "SENT", providerMessageId: "c1", to: "+2001" });
  await row(orgC, { status: "FAILED", to: "+2002", error: "Rejected before sending" });
  await row(orgC, { direction: "INBOUND", status: "RECEIVED", providerMessageId: "rc1", from: "+2001", to: "+2000", createdAt: hours(1) });
  await row(orgC, { direction: "INBOUND", status: "RECEIVED", providerMessageId: "rc2", from: "+2002", to: "+2000", createdAt: hours(1) });
  const r = await whatsappInsights({ organizationId: orgC, workspaceId: "ws1" }, new Date("2026-12-01"), new Date("2026-12-14"));
  assert.equal(r.sent, 1);
  assert.equal(r.replied, 1);
  assert.equal(r.rates.replied, 1);
});
