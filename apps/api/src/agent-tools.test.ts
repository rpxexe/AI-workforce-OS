// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, nodeConfigSchemas, toolConfigSchemas, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { createToolExecutor, createToolRegistry, customerPhone, defineTool, toolRegistry, localTime, zonedTime, type CalendarSync, type ToolContext, type ToolScope } from "@workforce/tools";
import type { TelephonyProvider } from "@workforce/telephony";
import { z } from "zod";
import { buildApp } from "./app.ts";
import { smsSender } from "./sms.ts";
import { placeDueCallbacks } from "./callbacks.ts";
import { channelService } from "./channels/service.ts";
import { whatsappSender } from "./whatsapp.ts";
import { ChannelError, type WhatsAppProvider } from "@workforce/channels";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let employee: string;

before(async () => {
  app = await buildApp({ authenticate: headerAuth, logger: false });
  ws = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]?.id ?? "";
  employee = (
    await app.inject({
      method: "POST",
      url: `/workspaces/${ws}/employees`,
      headers: adminOf(org),
      payload: { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales assistant" },
    })
  ).json<EmployeeDetail>().id;
  await prisma.toolPermission.createMany({ data: ["end_call", "probe_tool"].map((tool) => ({ employeeId: employee, tool, permissions: ["call:end"], config: {}, grantedBy: "test" })) });
});
after(async () => {
  await deleteOrgs(org);
  await app.close();
});

test("workflow Tool steps accept only the workflow tool list", () => {
  const step = (tool: string) => nodeConfigSchemas.tool.safeParse({ tool, employeeId: "emp_1" }).success;
  assert.equal(step("send_webhook"), true);
  assert.equal(step("send_sms"), false);
});

test("tools receive the channel and call id from the scope", async () => {
  const probe = defineTool({
    name: "probe_tool" as never,
    title: "Probe",
    description: "Test probe",
    input: z.object({}),
    output: z.object({ channel: z.string(), callId: z.string().nullable() }),
    config: z.object({}),
    permissions: ["call:end"],
    timeoutMs: 1000,
    retry: { attempts: 1, backoffMs: 0 },
    execute: async (_input, ctx) => ({ channel: ctx.channel, callId: ctx.callId ?? null }),
  });
  const scope: ToolScope = {
    organizationId: org,
    workspaceId: ws,
    employeeId: employee,
    conversationId: "conversation-test",
    channel: "voice",
    callId: "c1",
    timezone: "Asia/Kolkata",
  };
  const out = await createToolExecutor(createToolRegistry([probe])).execute({ id: "x", name: "probe_tool", input: {} }, scope, AbortSignal.timeout(5000));
  assert.equal(out.status, "SUCCEEDED");
  assert.deepEqual(JSON.parse(out.result.content), { channel: "voice", callId: "c1" });
});

test("end_call outside voice is refused", async () => {
  const scope: ToolScope = { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: "conversation-test", channel: "web", timezone: "Asia/Kolkata" };
  const out = await createToolExecutor(toolRegistry).execute({ id: "x", name: "end_call", input: {} }, scope, AbortSignal.timeout(5000));
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /Only available on phone calls/);
});

test("send_sms DLT sender id is 6 capital letters", () => {
  const dlt = (senderId: string) =>
    toolConfigSchemas.send_sms.safeParse({ phoneNumberId: "p1", dlt: { entityId: "e", senderId, templates: [{ name: "n", templateId: "t", text: "Hi {#var#}" }] } }).success;
  assert.equal(dlt("abcdef"), false);
  assert.equal(dlt("ABCDEF"), true);
});

async function recipientCtx(externalId: string | null, phone: string | null, conversationId: string): Promise<ToolContext<unknown>> {
  const customer = externalId
    ? await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId, profile: phone ? { create: { phone } } : undefined } })
    : null;
  return {
    organizationId: org,
    workspaceId: ws,
    employeeId: employee,
    conversationId,
    customerId: customer?.id,
    channel: "voice",
    timezone: "Asia/Kolkata",
    executionId: "e1",
    config: {},
    signal: AbortSignal.timeout(5000),
    fetch,
  };
}

test("verified caller id wins over profile phone", async () => {
  const ctx = await recipientCtx("+919800000010", "9800000011", "conv-r1");
  assert.deepEqual(await customerPhone(ctx, "send_sms"), { to: "+919800000010", verified: true });
});

test("web chat uses profile phone", async () => {
  const ctx = await recipientCtx("visitor-r2", "98000 00012", "conv-r2");
  assert.deepEqual(await customerPhone(ctx, "send_sms"), { to: "+919800000012", verified: false });
});

test("a second different profile number is refused", async () => {
  const ctx = await recipientCtx("visitor-r3", "+919800000002", "conv-r3");
  await prisma.toolExecution.create({
    data: { id: "te-r3", organizationId: org, workspaceId: ws, employeeId: employee, conversationId: "conv-r3", tool: "send_sms", status: "SUCCEEDED", input: {}, output: { to: "+919800000001" }, attempts: 1, durationMs: 1 },
  });
  await assert.rejects(customerPhone(ctx, "send_sms"), /already used …0001/);
});

test("no customer → refused", async () => {
  await assert.rejects(customerPhone(await recipientCtx(null, null, "conv-r4"), "send_sms"), /no identified customer/);
});

// Calendar availability, reschedule, cancel.
const IST = "Asia/Kolkata";
const hours = defaultEmployeeConfig(IST).workingHours;
const futureWeekday = () => {
  const d = new Date(Date.now() + 14 * 86_400_000);
  while ([0, 6].includes(new Date(d.toLocaleDateString("sv-SE", { timeZone: IST }) + "T00:00:00Z").getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toLocaleDateString("sv-SE", { timeZone: IST });
};
async function calendarRun(name: string, input: unknown, customerId: string | undefined, key: string, calendar?: CalendarSync) {
  for (const [tool, p] of [["calendar_check_availability", "calendar:read"], ["calendar_reschedule", "calendar:write"], ["calendar_cancel", "calendar:write"], ["calendar_book_meeting", "calendar:write"]] as const)
    await prisma.toolPermission.upsert({
      where: { employeeId_tool: { employeeId: employee, tool } },
      update: {},
      create: { employeeId: employee, tool, permissions: [p], config: tool === "calendar_book_meeting" ? { reminderMinutes: 60 } : {}, grantedBy: "test" },
    });
  const services = calendar && { startWorkflow: async () => ({ executionId: "x" }), sendSms: async () => ({ messageId: "x" }), sendWhatsApp: async () => {}, calendar };
  const out = await createToolExecutor(toolRegistry, services && { services }).execute(
    { id: key, name, input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId, channel: "web_chat", timezone: IST, workingHours: hours },
    AbortSignal.timeout(5000),
  );
  return { ok: out.status === "SUCCEEDED", body: JSON.parse(out.result.content) as Record<string, unknown> };
}
const mkEvent = async (customerId: string, date: string, time: string, extra = {}) => {
  const startsAt = zonedTime(date, time, IST) as Date;
  return prisma.calendarEvent.create({
    data: { organizationId: org, workspaceId: ws, employeeId: employee, customerId, title: "Demo", startsAt, endsAt: new Date(startsAt.getTime() + 30 * 60_000), timezone: IST, ...extra },
  });
};
const mkCustomer = (externalId: string) => prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId } });

test("availability lists free slots inside working hours and skips busy ones", async () => {
  const c = await mkCustomer("cal-a");
  const date = futureWeekday();
  await mkEvent(c.id, date, "10:00");
  const { ok, body } = await calendarRun("calendar_check_availability", { date, durationMinutes: 30 }, c.id, "av1");
  assert.ok(ok);
  assert.deepEqual(body.busy, [{ start: "10:00", end: "10:30" }]);
  assert.deepEqual(body.free, [{ start: "09:00", end: "10:00" }, { start: "10:30", end: "17:00" }]);
  const sunday = new Date(date + "T00:00:00Z");
  sunday.setUTCDate(sunday.getUTCDate() + ((7 - sunday.getUTCDay()) % 7));
  const closed = await calendarRun("calendar_check_availability", { date: sunday.toISOString().slice(0, 10) }, c.id, "av2");
  assert.deepEqual(closed.body.free, []);
});

test("reschedule moves the customer's own event and recomputes reminderAt", async () => {
  const c = await mkCustomer("cal-b");
  const date = futureWeekday();
  const ev = await mkEvent(c.id, date, "11:00", { attendeeEmail: "a@example.com", reminderAt: new Date(zonedTime(date, "10:00", IST)!) });
  const { ok, body } = await calendarRun("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "14:00" }, c.id, "rs1");
  assert.ok(ok);
  assert.equal(body.status, "rescheduled");
  const after = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } });
  assert.equal(after.startsAt.toISOString(), zonedTime(date, "14:00", IST)!.toISOString());
  assert.equal(after.reminderAt?.toISOString(), zonedTime(date, "13:00", IST)!.toISOString());
});

test("reschedule stores the new ref when the provider moved the booking elsewhere, and forgets it when the booking was lost", async () => {
  const c = await mkCustomer("cal-swap");
  const date = futureWeekday();
  const sync = (answer: Awaited<ReturnType<CalendarSync["move"]>>): CalendarSync => ({ busy: async () => [], push: async () => null, move: async () => answer, cancel: async () => {} });
  const ref = { externalProvider: "calendly", externalEventId: "old-id" };
  const ev = await mkEvent(c.id, date, "09:00", ref);
  assert.ok((await calendarRun("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "09:30" }, c.id, "sw1", sync({ provider: "calendly", id: "new-id" }))).ok);
  const swapped = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } });
  assert.deepEqual([swapped.externalProvider, swapped.externalEventId], ["calendly", "new-id"]);

  assert.ok((await calendarRun("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "13:00" }, c.id, "sw2", sync(null))).ok);
  assert.equal((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } })).externalEventId, "new-id");

  assert.ok((await calendarRun("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "16:30" }, c.id, "sw3", sync("lost"))).ok);
  const lost = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } });
  assert.deepEqual([lost.externalProvider, lost.externalEventId], [null, null]);
});

test("reschedule/cancel of another customer's event says not found and changes nothing", async () => {
  const owner = await mkCustomer("cal-c1");
  const other = await mkCustomer("cal-c2");
  const date = futureWeekday();
  const ev = await mkEvent(owner.id, date, "15:00");
  for (const [name, input] of [["calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "16:00" }], ["calendar_cancel", { date, time: "15:00" }], ["calendar_cancel", { eventId: ev.id }]] as const) {
    const r = await calendarRun(name, input, other.id, `x-${name}-${Math.random()}`);
    assert.equal(r.ok, false);
    assert.match(String(r.body.error), /No booking of this customer/);
  }
  const after = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } });
  assert.equal(after.canceledAt, null);
  assert.equal(after.startsAt.toISOString(), ev.startsAt.toISOString());
});

test("a canceled event no longer blocks booking that slot", async () => {
  const c = await mkCustomer("cal-d");
  const date = futureWeekday();
  const ev = await mkEvent(c.id, date, "12:00");
  const book = () => calendarRun("calendar_book_meeting", { title: "New", date, time: "12:00" }, c.id, `bk-${Math.random()}`);
  assert.equal((await book()).body.status, "conflict");
  assert.ok((await calendarRun("calendar_cancel", { eventId: ev.id }, c.id, "cn1")).ok);
  assert.equal((await book()).body.status, "booked");
});

// Customer tools: lookup, update, note, task.
async function customerRun(name: string, input: unknown, customerId: string | undefined, key: string) {
  const tool = name as "lookup_customer";
  const p = name === "lookup_customer" ? "customer:read" : "customer:write";
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool } },
    update: {},
    create: { employeeId: employee, tool, permissions: [p], config: {}, grantedBy: "test" },
  });
  const out = await createToolExecutor(toolRegistry).execute(
    { id: key, name, input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId, channel: "web_chat", timezone: IST },
    AbortSignal.timeout(5000),
  );
  return { ok: out.status === "SUCCEEDED", body: JSON.parse(out.result.content) as Record<string, unknown> };
}

test("lookup returns only the current customer", async () => {
  const a = await mkCustomer("cu-a");
  const b = await mkCustomer("cu-b");
  await prisma.customerProfile.create({ data: { customerId: a.id, name: "Asha", email: "asha@example.com" } });
  await prisma.customerProfile.create({ data: { customerId: b.id, name: "Bina" } });
  await prisma.customerMemory.create({ data: { customerId: a.id, category: "preference", key: "language", value: "Hindi" } });
  await prisma.customerMemory.create({ data: { customerId: b.id, category: "fact", key: "secret_plan", value: "other" } });
  const r = await customerRun("lookup_customer", {}, a.id, "lu1");
  assert.ok(r.ok);
  assert.equal(r.body.name, "Asha");
  assert.deepEqual(r.body.memories, [{ category: "preference", key: "language", value: "Hindi" }]);
  assert.equal((await customerRun("lookup_customer", {}, undefined, "lu2")).ok, false);
});

test("update writes profile and memories with an audit row", async () => {
  const c = await mkCustomer("cu-c");
  const r = await customerRun("update_customer", { profile: { name: "Chitra", company: "Acme" }, memories: [{ category: "preference", key: "contact_time", value: "evenings" }] }, c.id, "up1");
  assert.ok(r.ok);
  const profile = await prisma.customerProfile.findUniqueOrThrow({ where: { customerId: c.id } });
  assert.equal(profile.name, "Chitra");
  assert.equal(profile.company, "Acme");
  const mem = await prisma.customerMemory.findFirstOrThrow({ where: { customerId: c.id, key: "contact_time" } });
  assert.equal(mem.value, "evenings");
  assert.equal(mem.confidence, 1);
  assert.equal(mem.conversationId, "conv-up1");
  const log = await prisma.customerAuditLog.findFirstOrThrow({ where: { customerId: c.id, action: "employee_update" } });
  assert.equal(log.actorId, `employee:${employee}`);
  assert.equal((log.detail as { tool: string }).tool, "update_customer");
});

test("an Aadhaar number is refused", async () => {
  const c = await mkCustomer("cu-d");
  const r = await customerRun("update_customer", { memories: [{ category: "fact", key: "note", value: "my aadhaar is 2345 6789 0124" }] }, c.id, "up2");
  assert.equal(r.ok, false);
  assert.match(String(r.body.error), /not stored/);
  assert.equal(await prisma.customerMemory.count({ where: { customerId: c.id } }), 0);
});

test("note and task become fact and follow_up memories, several can exist", async () => {
  const c = await mkCustomer("cu-e");
  assert.ok((await customerRun("create_note", { text: "Prefers WhatsApp" }, c.id, "nt1")).ok);
  assert.ok((await customerRun("create_note", { text: "Has two shops" }, c.id, "nt2")).ok);
  assert.ok((await customerRun("create_task", { text: "Send price list", dueDate: "2030-01-15", dueTime: "10:30" }, c.id, "tk1")).ok);
  const mems = await prisma.customerMemory.findMany({ where: { customerId: c.id } });
  assert.equal(mems.filter((m) => m.category === "fact" && /^note_\d{12}_[0-9a-f]{4}$/.test(m.key)).length, 2);
  const task = mems.find((m) => m.category === "follow_up");
  assert.match(task?.key ?? "", /^task_/);
  assert.equal(task?.value, "Send price list (due 2030-01-15 10:30 Asia/Kolkata)");
});

test("a note over 200 characters is refused and nothing is stored", async () => {
  const c = await mkCustomer("cu-f");
  assert.equal((await customerRun("create_note", { text: "x".repeat(201) }, c.id, "nt3")).ok, false);
  assert.equal(await prisma.customerMemory.count({ where: { customerId: c.id } }), 0);
  assert.ok((await customerRun("create_note", { text: "x".repeat(200) }, c.id, "nt4")).ok);
});

// capture_lead and the leads CSV.
async function leadRun(input: unknown, customerId: string | undefined, key: string, config: Record<string, unknown>, fetchImpl?: typeof fetch) {
  const permission = { employeeId: employee, tool: "capture_lead" as const };
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: permission },
    update: { config: config as object },
    create: { ...permission, permissions: ["customer:write"], config: config as object, grantedBy: "test" },
  });
  const out = await createToolExecutor(toolRegistry, fetchImpl ? { fetch: fetchImpl } : undefined).execute(
    { id: key, name: "capture_lead", input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId, channel: "web_chat", timezone: IST },
    AbortSignal.timeout(5000),
  );
  return { ok: out.status === "SUCCEEDED", body: JSON.parse(out.result.content) as Record<string, unknown> };
}
const leadFields = { fields: ["name", "phone", "email", "need", "company"] };

test("capture_lead saves lead memories and profile fields", async () => {
  const c = await mkCustomer("ld-a");
  const r = await leadRun({ fields: { name: "Lata", phone: "+919800000001", need: "50 chairs", company: "Lata Interiors" } }, c.id, "ld1", leadFields);
  assert.ok(r.ok);
  assert.equal(r.body.webhook, "none");
  const profile = await prisma.customerProfile.findUniqueOrThrow({ where: { customerId: c.id } });
  assert.equal(profile.name, "Lata");
  assert.equal(profile.phone, "+919800000001");
  const mems = await prisma.customerMemory.findMany({ where: { customerId: c.id, category: "lead" } });
  assert.deepEqual(mems.map((m) => m.key).sort(), ["company", "lead_captured_at", "lead_source", "need"]);
  assert.equal(mems.find((m) => m.key === "lead_source")?.value, "web_chat");
  assert.equal(mems.find((m) => m.key === "company")?.value, "Lata Interiors");
  assert.equal((await customerRun("lookup_customer", {}, undefined, "ld1x")).ok, false);
  assert.equal((await leadRun({ fields: { need: "x" } }, undefined, "ld1y", leadFields)).ok, false);
});

test("capture_lead sends the lead to the CRM with the profile's identity; a CRM refusal keeps the lead and says failed", async () => {
  const c = await mkCustomer("ld-crm");
  await prisma.customerProfile.upsert({ where: { customerId: c.id }, update: { phone: "+919800000077" }, create: { customerId: c.id, phone: "+919800000077" } });
  const synced: unknown[] = [];
  let refuse = false;
  const run = (key: string, fields: Record<string, string>) =>
    createToolExecutor(toolRegistry, {
      services: {
        startWorkflow: async () => ({ executionId: "x" }),
        sendSms: async () => ({ messageId: "x" }),
        sendWhatsApp: async () => {},
        syncCrm: async (_scope, record) => {
          if (refuse) throw new Error("HubSpot answered 403: missing scope");
          synced.push(record);
          return { provider: "hubspot", id: "101", created: true };
        },
      },
    }).execute(
      { id: key, name: "capture_lead", input: { fields } },
      { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId: c.id, channel: "voice", timezone: IST },
      AbortSignal.timeout(5000),
    );
  await leadRun({ fields: { need: "seed" } }, c.id, "ld-crm0", leadFields); // grants the tool with leadFields
  const ok = await run("ld-crm1", { name: "Lata Rao", need: "50 chairs" });
  assert.equal(ok.status, "SUCCEEDED", ok.result.content);
  assert.equal(JSON.parse(ok.result.content).crm, "synced");
  assert.deepEqual(synced.at(-1), { phone: "+919800000077", name: "Lata Rao", details: { need: "50 chairs" }, source: "voice" });
  refuse = true;
  const failed = await run("ld-crm2", { need: "60 chairs" });
  assert.equal(failed.status, "SUCCEEDED");
  assert.equal(JSON.parse(failed.result.content).crm, "failed");
  assert.equal((await prisma.customerMemory.findFirstOrThrow({ where: { customerId: c.id, key: "need" } })).value, "60 chairs");
});

test("unknown lead field refused", async () => {
  const c = await mkCustomer("ld-b");
  const r = await leadRun({ fields: { need: "x", favourite_color: "red" } }, c.id, "ld2", leadFields);
  assert.equal(r.ok, false);
  assert.match(String(r.body.error), /Unknown lead field: favourite_color/);
  assert.equal(await prisma.customerMemory.count({ where: { customerId: c.id } }), 0);
});

test("webhook failure still saves", async () => {
  const c = await mkCustomer("ld-c");
  const calls: { url: string; key: string | null }[] = [];
  const failing = (async (url: string, init: RequestInit) => {
    calls.push({ url, key: new Headers(init.headers).get("idempotency-key") });
    return new Response("no", { status: 500 });
  }) as unknown as typeof fetch;
  const r = await leadRun({ fields: { need: "sofa" } }, c.id, "ld3", { ...leadFields, webhookUrl: "https://example.com/hook" }, failing);
  assert.ok(r.ok);
  assert.equal(r.body.webhook, "failed");
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.key); // the executor's execution id
  assert.equal((await prisma.customerMemory.findFirstOrThrow({ where: { customerId: c.id, key: "need" } })).value, "sofa");
});

test("leads.csv lists lead customers of this workspace only, escapes formula cells", async () => {
  const c = await mkCustomer("ld-d");
  const conv = await prisma.conversation.create({ data: { organizationId: org, workspaceId: ws, employeeId: employee, channel: "web_chat", title: "Lead", createdBy: "test" } });
  await prisma.customerMemory.createMany({
    data: [
      { customerId: c.id, category: "lead", key: "need", value: '=HYPERLINK("x")' },
      { customerId: c.id, category: "lead", key: "company", value: "Acme Ltd" },
      { customerId: c.id, category: "lead", key: "lead_captured_at", value: "2030-01-01T00:00:00.000Z", conversationId: conv.id },
    ],
  });
  await prisma.customerProfile.create({ data: { customerId: c.id, name: "Dev, Jr", phone: "-5" } });
  const plain = await mkCustomer("ld-e"); // not a lead
  await prisma.customerProfile.create({ data: { customerId: plain.id, name: "Not A Lead" } });
  const res = await app.inject({ method: "GET", url: `/workspaces/${ws}/customers/leads.csv`, headers: adminOf(org) });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers["content-type"]), /^text\/csv; charset=utf-8/);
  assert.ok(/^"name","phone","email",.*"need".*,"captured_at","employee"\r\n/.test(res.body));
  assert.ok(res.body.includes(`"Dev, Jr","'-5",""`));
  assert.ok(res.body.includes(`"'=HYPERLINK(""x"")"`));
  assert.match(res.body.split("\r\n")[0] ?? "", /"company"/); // company is a lead column, not dropped
  assert.ok(res.body.includes('"Acme Ltd"'));
  assert.ok(res.body.includes('"Ava"'));
  assert.ok(!res.body.includes("Not A Lead"));
  const future = await app.inject({ method: "GET", url: `/workspaces/${ws}/customers/leads.csv?from=2999-01-01`, headers: adminOf(org) });
  assert.equal(future.body.trim().split("\r\n").length, 1);
});

test("members get 403 on leads.csv", async () => {
  assert.equal((await app.inject({ method: "GET", url: `/workspaces/${ws}/customers/leads.csv`, headers: memberOf(org) })).statusCode, 403);
});

// send_sms with a fake telephony provider that records its calls.
const sent: { from: string; to: string; text: string; dlt?: { entityId: string; templateId: string } }[] = [];
const fakeSms = {
  name: "fakesms",
  async sendSms(o: (typeof sent)[number]) {
    sent.push(o);
    return { messageId: `sms-${sent.length}` };
  },
} as unknown as TelephonyProvider;
const smsConfig = (phoneNumberId: string) => ({
  phoneNumberId,
  dlt: { entityId: "E1", senderId: "AVODAH", templates: [{ name: "otp", templateId: "T1", text: "Hi {#var#}, your code is {#var#}." }] },
});
const mkNumber = (number: string, ws2 = ws) =>
  prisma.phoneNumber.create({ data: { organizationId: org, workspaceId: ws2, employeeId: employee, number, provider: "fakesms", providerNumberId: number, greeting: "Hi", createdBy: "test" } });

async function smsRun(input: unknown, externalId: string, key: string, numberId: string, conversationId = `conv-${key}`) {
  const customer = await prisma.customer.upsert({
    where: { workspaceId_externalId: { workspaceId: ws, externalId } },
    update: {},
    create: { organizationId: org, workspaceId: ws, externalId },
  });
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "send_sms" } },
    update: { config: smsConfig(numberId) },
    create: { employeeId: employee, tool: "send_sms", permissions: ["sms:send"], config: smsConfig(numberId), grantedBy: "test" },
  });
  const out = await createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendWhatsApp: async () => {}, sendSms: smsSender(async () => fakeSms) } }).execute(
    { id: key, name: "send_sms", input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId, customerId: customer.id, channel: "voice", timezone: IST },
    AbortSignal.timeout(5000),
  );
  return { ok: out.status === "SUCCEEDED", body: JSON.parse(out.result.content) as Record<string, unknown> };
}

test("free text to a non-Indian number", async () => {
  const n = await mkNumber("+14155550101");
  const r = await smsRun({ body: "See you at 3" }, "+14155550199", "sms1", n.id);
  assert.ok(r.ok, JSON.stringify(r.body));
  assert.equal(r.body.to, "+14155550199");
  assert.deepEqual(sent.at(-1), { from: "+14155550101", to: "+14155550199", text: "See you at 3", dlt: undefined });
  const row = await prisma.channelMessage.findFirstOrThrow({ where: { organizationId: org, channel: "sms", to: "+14155550199" } });
  assert.equal(row.status, "SENT");
});

test("+91 needs a registered template, filled in order", async () => {
  const n = await mkNumber("+14155550102");
  const r = await smsRun({ template: "otp", variables: ["Asha", "4821"] }, "+919800000101", "sms2", n.id);
  assert.ok(r.ok, JSON.stringify(r.body));
  assert.equal(sent.at(-1)?.text, "Hi Asha, your code is 4821.");
  assert.deepEqual(sent.at(-1)?.dlt, { entityId: "E1", templateId: "T1" });
  const wrong = await smsRun({ template: "otp", variables: ["Asha"] }, "+919800000101", "sms2b", n.id);
  assert.equal(wrong.ok, false);
  assert.match(String(wrong.body.error ?? JSON.stringify(wrong.body)), /needs 2 values/);
});

test("+91 free text refused listing templates", async () => {
  const n = await mkNumber("+14155550103");
  const before = sent.length;
  const r = await smsRun({ body: "hello" }, "+919800000102", "sms3", n.id);
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.body), /Indian numbers need a registered template: otp/);
  assert.equal(sent.length, before);
});

test("phone number of another workspace refused", async () => {
  const other = (await prisma.workspace.create({ data: { organizationId: org, name: "Other" } })).id;
  const n = await mkNumber("+14155550104", other);
  const before = sent.length;
  const r = await smsRun({ body: "hi" }, "+14155550198", "sms4", n.id);
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.body), /phone number was not found/);
  assert.equal(sent.length, before);
});

test("a second, different number in the same conversation is refused", async () => {
  const n = await mkNumber("+14155550105");
  const conv = "conv-sms5";
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "visitor-sms5", profile: { create: { phone: "+14155550501" } } } });
  const run = (key: string) =>
    createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendWhatsApp: async () => {}, sendSms: smsSender(async () => fakeSms) } }).execute(
      { id: key, name: "send_sms", input: { body: "hi" } },
      { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: conv, customerId: c.id, channel: "web_chat", timezone: IST },
      AbortSignal.timeout(5000),
    );
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "send_sms" } },
    update: { config: smsConfig(n.id) },
    create: { employeeId: employee, tool: "send_sms", permissions: ["sms:send"], config: smsConfig(n.id), grantedBy: "test" },
  });
  assert.equal((await run("sms5a")).status, "SUCCEEDED");
  await prisma.customerProfile.update({ where: { customerId: c.id }, data: { phone: "+14155550502" } });
  const second = await run("sms5b");
  assert.equal(second.status, "FAILED");
  assert.match(second.result.content, /already used …0501/);
});

// send_whatsapp through the real channel service with a fake provider.
const waSent: { to: string; text: string; template?: unknown }[] = [];
let waFail: string | null = null;
const fakeWa = {
  kind: "whatsapp",
  name: "meta",
  async send(m: { to: string; text: string; template?: unknown }) {
    if (waFail) throw new ChannelError(waFail);
    waSent.push(m);
    return { providerMessageId: `wa-${waSent.length}`, attempts: 1 };
  },
} as unknown as WhatsAppProvider;
const waService = channelService({ ai: {} as never, stt: async () => null, whatsapp: async () => fakeWa, email: async () => fakeWa, telephony: async () => { throw new Error("no telephony"); }, log: console as never, enqueue: async () => {} });
const waRun = (key: string, customerId: string, conversationId: string, input: Record<string, unknown> = { text: "Your table is booked" }) =>
  createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendSms: async () => ({ messageId: "x" }), sendWhatsApp: whatsappSender(waService.send) } }).execute(
    { id: key, name: "send_whatsapp", input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId, customerId, channel: "web_chat", timezone: IST },
    AbortSignal.timeout(5000),
  );
async function waSetup(phone: string) {
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } },
    update: {},
    create: { employeeId: employee, tool: "send_whatsapp", permissions: ["whatsapp:send"], config: {}, grantedBy: "test" },
  });
  return prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: `visitor-${phone}`, profile: { create: { phone } } } });
}

test("send_whatsapp: no channel refused", async () => {
  const c = await waSetup("+14155550601");
  const out = await waRun("wa0", c.id, "conv-wa0");
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /no WhatsApp channel/);
});

test("send_whatsapp: sends to the verified number, logs a ChannelMessage, one number per conversation", async () => {
  await prisma.employeeChannel.create({ data: { organizationId: org, workspaceId: ws, employeeId: employee, kind: "whatsapp", address: "wa-tool-test-addr", config: {}, secret: "s", createdBy: "test" } });
  const c = await waSetup("+14155550602");
  const out = await waRun("wa1", c.id, "conv-wa1");
  assert.equal(out.status, "SUCCEEDED", out.result.content);
  assert.deepEqual(JSON.parse(out.result.content), { to: "+14155550602", verified: false, sent: true });
  assert.equal(waSent.at(-1)?.to, "+14155550602");
  assert.equal(waSent.at(-1)?.text, "Your table is booked");
  const rows = await prisma.channelMessage.findMany({ where: { organizationId: org, channel: "whatsapp", to: "+14155550602" } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.status, "SENT");
  assert.equal(rows[0]?.conversationId, "conv-wa1");
  await prisma.customerProfile.update({ where: { customerId: c.id }, data: { phone: "+14155550603" } });
  const second = await waRun("wa1b", c.id, "conv-wa1");
  assert.equal(second.status, "FAILED");
  assert.match(second.result.content, /already used …0602/);
});

test("send_whatsapp: a disabled channel is refused", async () => {
  await prisma.employeeChannel.updateMany({ where: { organizationId: org, employeeId: employee, kind: "whatsapp" }, data: { enabled: false } });
  try {
    const c = await waSetup("+14155550607");
    const out = await waRun("wa-off", c.id, "conv-wa-off");
    assert.equal(out.status, "FAILED");
    assert.match(out.result.content, /no WhatsApp channel/);
  } finally {
    await prisma.employeeChannel.updateMany({ where: { organizationId: org, employeeId: employee, kind: "whatsapp" }, data: { enabled: true } });
  }
});

test("send_whatsapp: provider 24-hour error is passed through", async () => {
  const c = await waSetup("+14155550604");
  waFail = "Message failed: outside the 24-hour customer service window";
  try {
    const out = await waRun("wa2", c.id, "conv-wa2");
    assert.equal(out.status, "FAILED");
    assert.match(out.result.content, /outside the 24-hour customer service window/);
  } finally {
    waFail = null;
  }
  const row = await prisma.channelMessage.findFirstOrThrow({ where: { organizationId: org, channel: "whatsapp", to: "+14155550604" } });
  assert.equal(row.status, "FAILED");
});

test("send_whatsapp: an approved template is sent with its values and logged filled in; unknown or short ones are refused", async () => {
  const c = await waSetup("+14155550605");
  const templates = [{ name: "booking_reminder", language: "en_US", text: "Hi {{1}}, your table is at {{2}}." }];
  await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: { templates } } });
  try {
    const unknown = await waRun("wa-t0", c.id, "conv-wa-t", { template: "nope" });
    assert.equal(unknown.status, "FAILED");
    assert.match(unknown.result.content, /Unknown template .*nope.*booking_reminder/);
    const short = await waRun("wa-t1", c.id, "conv-wa-t", { template: "booking_reminder", variables: ["Asha"] });
    assert.equal(short.status, "FAILED");
    assert.match(short.result.content, /needs 2 values/);
    const out = await waRun("wa-t2", c.id, "conv-wa-t", { template: "booking_reminder", variables: ["Asha", "8 pm"] });
    assert.equal(out.status, "SUCCEEDED", out.result.content);
    assert.deepEqual(waSent.at(-1)?.template, { name: "booking_reminder", language: "en_US", variables: ["Asha", "8 pm"] });
    const row = await prisma.channelMessage.findFirstOrThrow({ where: { organizationId: org, channel: "whatsapp", to: "+14155550605" } });
    assert.equal(row.text, "Hi Asha, your table is at 8 pm.");
  } finally {
    await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: {} } });
  }
});

test("send_whatsapp: a file from the tool's list goes by its link with the text as caption; unknown names are refused", async () => {
  const c = await waSetup("+14155550610");
  const files = [{ name: "Price list", url: "https://cdn.example.com/prices.pdf", kind: "document" }];
  await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: { files } } });
  try {
    const unknown = await waRun("wa-f0", c.id, "conv-wa-f", { file: "menu" });
    assert.equal(unknown.status, "FAILED");
    assert.equal(JSON.parse(unknown.result.content).error, 'Unknown file "menu". Files: Price list');
    const out = await waRun("wa-f1", c.id, "conv-wa-f", { file: "price list", text: "Here are our prices" });
    assert.equal(out.status, "SUCCEEDED", out.result.content);
    assert.equal(JSON.parse(out.result.content).file, "Price list");
    const last = waSent.at(-1) as { to: string; text: string; media?: unknown };
    assert.deepEqual([last.to, last.text, last.media], ["+14155550610", "Here are our prices", { url: files[0]!.url, kind: "document", filename: "Price list" }]);
    assert.match(toolRegistry.specs(["send_whatsapp"], { send_whatsapp: { files } })[0]!.description, /^Send a WhatsApp message.*Files you can send: "Price list" \(document\)\.$/);
  } finally {
    await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: {} } });
  }
});

test("send_whatsapp: a WhatsApp opt-out blocks template sends but not free-form messages", async () => {
  const c = await waSetup("+14155550609");
  await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: { templates: [{ name: "reminder", language: "en_US", text: "Hi {{1}}." }] } } });
  await prisma.optOut.create({ data: { organizationId: org, phone: "+14155550609", channel: "whatsapp" } });
  try {
    const before = waSent.length;
    const blocked = await waRun("wa-oo1", c.id, "conv-wa-oo", { template: "reminder", variables: ["Asha"] });
    assert.equal(blocked.status, "FAILED");
    assert.match(blocked.result.content, /opted out of WhatsApp messages from this business/);
    assert.equal(waSent.length, before);
    const free = await waRun("wa-oo2", c.id, "conv-wa-oo");
    assert.equal(free.status, "SUCCEEDED", free.result.content);
  } finally {
    await prisma.optOut.deleteMany({ where: { organizationId: org } });
    await prisma.toolPermission.update({ where: { employeeId_tool: { employeeId: employee, tool: "send_whatsapp" } }, data: { config: {} } });
  }
});

// run_workflow with a fake engine that records what it was asked to start.
const started: { scope: unknown; workflowId: string; input: Record<string, unknown>; startedBy: string }[] = [];
const wfRun = (key: string, workflowId: string, ctx: { conversationId: string; customerId?: string; channel?: string; callId?: string }, input: Record<string, unknown> = { reason: "refund" }) =>
  createToolExecutor(toolRegistry, {
    services: {
      startWorkflow: async (scope, id, i, by) => {
        started.push({ scope, workflowId: id, input: i, startedBy: by });
        return { executionId: "exec-1" };
      },
      sendSms: async () => ({ messageId: "x" }),
      sendWhatsApp: async () => {},
    },
  }).execute(
    { id: key, name: "run_workflow", input: { workflowId, input } },
    { organizationId: org, workspaceId: ws, employeeId: employee, channel: "web_chat", timezone: IST, ...ctx },
    AbortSignal.timeout(5000),
  );
async function wfSetup(workflowIds: string[]) {
  const wf = await prisma.workflow.create({ data: { organizationId: org, workspaceId: ws, name: "Refund", hookToken: "t", createdBy: "test" } });
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "run_workflow" } },
    update: { config: { workflowIds: [...workflowIds, wf.id] } },
    create: { employeeId: employee, tool: "run_workflow", permissions: ["workflow:run"], config: { workflowIds: [...workflowIds, wf.id] }, grantedBy: "test" },
  });
  const conv = await prisma.conversation.create({ data: { organizationId: org, workspaceId: ws, employeeId: employee, channel: "web_chat", title: "WF", createdBy: "test" } });
  return { wf, conv };
}

test("run_workflow: starts the workflow with input and customer", async () => {
  const { wf, conv } = await wfSetup([]);
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "visitor-wf1", profile: { create: { phone: "9876543210", email: "a@b.co", name: "Asha" } } } });
  const out = await wfRun("wf1", wf.id, { conversationId: conv.id, customerId: c.id });
  assert.equal(out.status, "SUCCEEDED", out.result.content);
  assert.deepEqual(JSON.parse(out.result.content), { executionId: "exec-1", to: "+919876543210" });
  const s = started.at(-1);
  assert.deepEqual(s?.scope, { organizationId: org, workspaceId: ws });
  assert.equal(s?.startedBy, `employee:${employee}`);
  assert.deepEqual(s?.input, { input: { reason: "refund" }, customer: { id: c.id, email: "a@b.co", name: "Asha", phone: "+919876543210" }, conversationId: conv.id });
});

test("run_workflow: the number it passed locks the conversation, a changed profile number is refused by send_sms", async () => {
  const { wf, conv } = await wfSetup([]);
  const n = await mkNumber("+14155550108");
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "send_sms" } },
    update: { config: smsConfig(n.id) },
    create: { employeeId: employee, tool: "send_sms", permissions: ["sms:send"], config: smsConfig(n.id), grantedBy: "test" },
  });
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "visitor-wf-lock", profile: { create: { phone: "+14155550801" } } } });
  const first = await wfRun("wf-lock", wf.id, { conversationId: conv.id, customerId: c.id });
  assert.equal(first.status, "SUCCEEDED", first.result.content);
  assert.equal(JSON.parse(first.result.content).to, "+14155550801");
  await prisma.customerProfile.update({ where: { customerId: c.id }, data: { phone: "+14155550802" } });
  const sms = await createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendWhatsApp: async () => {}, sendSms: smsSender(async () => fakeSms) } }).execute(
    { id: "wf-lock-sms", name: "send_sms", input: { body: "hi" } },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: conv.id, customerId: c.id, channel: "web_chat", timezone: IST },
    AbortSignal.timeout(5000),
  );
  assert.equal(sms.status, "FAILED");
  assert.match(sms.result.content, /already used …0801/);
});

test("run_workflow: an unlisted workflow is refused", async () => {
  const { conv } = await wfSetup([]);
  const other = await prisma.workflow.create({ data: { organizationId: org, workspaceId: ws, name: "Other", hookToken: "t", createdBy: "test" } });
  const before = started.length;
  const out = await wfRun("wf2", other.id, { conversationId: conv.id });
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /That workflow is not available/);
  assert.equal(started.length, before);
});

test("run_workflow: refused inside a workflow conversation", async () => {
  const { wf, conv } = await wfSetup([]);
  const out = await wfRun("wf3", wf.id, { conversationId: conv.id, channel: "workflow" });
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /started by a workflow/);
});

test("run_workflow: refused on a call a workflow placed", async () => {
  const { wf, conv } = await wfSetup([]);
  const call = await prisma.call.create({
    data: { organizationId: org, workspaceId: ws, employeeId: employee, employeeVersion: 1, workflowId: wf.id, conversationId: conv.id, direction: "OUTBOUND", status: "IN_PROGRESS", from: "+14155550700", to: "+14155550701", greeting: "Hi" },
  });
  const before = started.length;
  const out = await wfRun("wf4", wf.id, { conversationId: conv.id, channel: "voice", callId: call.id });
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /started by a workflow/);
  assert.equal(started.length, before);
});

test("run_workflow: granting another workspace's workflow is 400", async () => {
  const other = (await prisma.workspace.create({ data: { organizationId: org, name: "Elsewhere" } })).id;
  const foreign = await prisma.workflow.create({ data: { organizationId: org, workspaceId: other, name: "Foreign", hookToken: "t", createdBy: "test" } });
  const put = (workflowIds: string[]) =>
    app.inject({ method: "PUT", url: `/workspaces/${ws}/employees/${employee}/tools`, headers: adminOf(org), payload: { tools: [{ name: "run_workflow", config: { workflowIds } }] } });
  const res = await put([foreign.id]);
  assert.equal(res.statusCode, 400);
  assert.match(res.payload, /Workflow not found/);
  const own = await prisma.workflow.create({ data: { organizationId: org, workspaceId: ws, name: "Own", hookToken: "t", createdBy: "test" } });
  assert.equal((await put([own.id])).statusCode, 200);
});

test("run_workflow: an unexpected engine error is logged, not shown to the model", async () => {
  const { wf, conv } = await wfSetup([]);
  const logged: unknown[] = [];
  const out = await createToolExecutor(toolRegistry, {
    services: { startWorkflow: async () => { throw new Error("db exploded: secret"); }, sendSms: async () => ({ messageId: "x" }), sendWhatsApp: async () => {} },
    onError: (err) => logged.push(err),
  }).execute(
    { id: "wf5", name: "run_workflow", input: { workflowId: wf.id } },
    { organizationId: org, workspaceId: ws, employeeId: employee, channel: "web_chat", timezone: IST, conversationId: conv.id },
    AbortSignal.timeout(5000),
  );
  assert.equal(out.status, "FAILED");
  assert.doesNotMatch(out.result.content, /secret|exploded/);
  assert.equal(logged.length, 1);
});

// schedule_callback and the callback sweep.
const allDays = (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((day) => ({ day, enabled: true, start: "09:00", end: "17:00" }));
const cbHours = { timezone: IST, days: allDays };
const future = localTime(new Date(Date.now() + 30 * 86_400_000), IST).slice(0, 10);
async function cbRun(key: string, customerId: string | undefined, conversationId: string, input: { date: string; time: string; reason: string }) {
  await prisma.toolPermission.upsert({
    where: { employeeId_tool: { employeeId: employee, tool: "schedule_callback" } },
    update: {},
    create: { employeeId: employee, tool: "schedule_callback", permissions: ["call:schedule"], config: {}, grantedBy: "test" },
  });
  return createToolExecutor(toolRegistry).execute(
    { id: key, name: "schedule_callback", input },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId, customerId, channel: "web_chat", timezone: IST, workingHours: cbHours },
    AbortSignal.timeout(5000),
  );
}

test("schedule_callback books a callback event for the verified number", async () => {
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "+919800000201" } });
  const out = await cbRun("cb1", c.id, "conv-cb1", { date: future, time: "10:00", reason: "Talk about pricing" });
  assert.equal(out.status, "SUCCEEDED", out.result.content);
  const body = JSON.parse(out.result.content) as { eventId: string; to: string };
  assert.equal(body.to, "+919800000201");
  const row = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: body.eventId } });
  assert.equal(row.callbackPhone, "+919800000201");
  assert.equal(row.title, "Callback: Talk about pricing");
  assert.equal(row.customerId, c.id);
  assert.equal(row.endsAt.getTime() - row.startsAt.getTime(), 15 * 60_000);
  assert.equal(row.callbackStatus, null);
});

test("schedule_callback: outside working hours, in the past, or without a customer is refused", async () => {
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "+919800000202" } });
  const late = await cbRun("cb2a", c.id, "conv-cb2", { date: future, time: "20:00", reason: "x" });
  assert.equal(late.status, "FAILED");
  assert.match(late.result.content, /outside working hours/);
  const edge = await cbRun("cb2b", c.id, "conv-cb2", { date: future, time: "16:50", reason: "x" });
  assert.equal(edge.status, "FAILED", "the 15 minutes must end by closing time");
  const past = await cbRun("cb2c", c.id, "conv-cb2", { date: "2020-01-06", time: "10:00", reason: "x" });
  assert.match(past.result.content, /in the past/);
  const none = await cbRun("cb2d", undefined, "conv-cb2", { date: future, time: "10:00", reason: "x" });
  assert.match(none.result.content, /no identified customer/);
});

test("schedule_callback: a second, different profile number in the conversation is refused", async () => {
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "visitor-cb3", profile: { create: { phone: "+14155550701" } } } });
  assert.equal((await cbRun("cb3a", c.id, "conv-cb3", { date: future, time: "12:00", reason: "x" })).status, "SUCCEEDED");
  await prisma.customerProfile.update({ where: { customerId: c.id }, data: { phone: "+14155550702" } });
  const second = await cbRun("cb3b", c.id, "conv-cb3", { date: future, time: "11:00", reason: "x" });
  assert.equal(second.status, "FAILED");
  assert.match(second.result.content, /already used …0701/);
});

async function dueEvent(minutesAgo: number, extra: { canceledAt?: Date } = {}) {
  return prisma.calendarEvent.create({
    data: {
      organizationId: org, workspaceId: ws, employeeId: employee, title: "Callback: x", notes: "pricing", timezone: IST,
      startsAt: new Date(Date.now() - minutesAgo * 60_000), endsAt: new Date(Date.now() - minutesAgo * 60_000 + 900_000),
      callbackPhone: "+919800000301", ...extra,
    },
  });
}
const status = async (id: string) => (await prisma.calendarEvent.findUniqueOrThrow({ where: { id } })).callbackStatus;

test("the sweep places each due callback once", async () => {
  const e = await dueEvent(1);
  const placed: { key?: string; to: string; greeting: string }[] = [];
  const place = async (scope: { idempotencyKey: string }, _employee: string, body: { to: string; greeting: string }) => {
    placed.push({ key: scope.idempotencyKey, ...body });
    return { id: "call-1" };
  };
  await Promise.all([placeDueCallbacks(place, console), placeDueCallbacks(place, console)]);
  await placeDueCallbacks(place, console);
  const mine = placed.filter((p) => p.key === `callback:${e.id}`);
  assert.equal(mine.length, 1);
  assert.doesNotMatch(mine[0]!.greeting, /pricing/);
  assert.match(mine[0]!.greeting, /calling you back/);
  assert.equal(await status(e.id), "placed");
  assert.equal((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: e.id } })).callbackCallId, "call-1");
});

test("a failing call is marked failed and not retried", async () => {
  const e = await dueEvent(1);
  let tries = 0;
  const place = async (scope: { idempotencyKey: string }) => {
    if (scope.idempotencyKey === `callback:${e.id}`) tries++;
    throw new Error("Your account is suspended");
  };
  const quiet = { error() {} };
  await placeDueCallbacks(place, quiet);
  await placeDueCallbacks(place, quiet);
  assert.equal(tries, 1);
  assert.equal(await status(e.id), "failed");
});

test("a canceled callback is not placed, and one missed by over 30 minutes is failed", async () => {
  const canceled = await dueEvent(1, { canceledAt: new Date() });
  const missed = await dueEvent(45);
  const keys: string[] = [];
  await placeDueCallbacks(async (scope) => (keys.push(scope.idempotencyKey), { id: "c" }), console);
  assert.ok(!keys.includes(`callback:${canceled.id}`) && !keys.includes(`callback:${missed.id}`));
  assert.equal(await status(canceled.id), null);
  assert.equal(await status(missed.id), "failed");
});

test("a callback whose schedule_callback grant was revoked is failed, not placed", async () => {
  const e = await dueEvent(1);
  await prisma.toolPermission.delete({ where: { employeeId_tool: { employeeId: employee, tool: "schedule_callback" } } });
  const keys: string[] = [];
  try {
    await placeDueCallbacks(async (scope) => (keys.push(scope.idempotencyKey), { id: "c" }), console);
  } finally {
    await prisma.toolPermission.create({ data: { employeeId: employee, tool: "schedule_callback", permissions: ["call:schedule"], config: {}, grantedBy: "test" } });
  }
  assert.ok(!keys.includes(`callback:${e.id}`));
  assert.equal(await status(e.id), "failed");
});

test("rescheduling a callback outside working hours is refused", async () => {
  const c = await mkCustomer("cal-cb-resched");
  const date = futureWeekday();
  const ev = await mkEvent(c.id, date, "10:00", { callbackPhone: "+919800000401" });
  const r = await calendarRun("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "20:00" }, c.id, "cb-resched-out");
  assert.equal(r.ok, false);
  assert.match(String(r.body.error), /outside working hours/);
  assert.equal((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } })).startsAt.toISOString(), ev.startsAt.toISOString());
});

test("schedule_callback over an existing meeting is refused", async () => {
  const c = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "+919800000203" } });
  const meet = await mkEvent(c.id, future, "14:00");
  const out = await cbRun("cb-busy", c.id, "conv-cb-busy", { date: future, time: "14:10", reason: "x" });
  assert.equal(out.status, "FAILED");
  assert.match(out.result.content, /clashes with a booking at .*14:00/);
  assert.equal(await prisma.calendarEvent.count({ where: { workspaceId: ws, callbackPhone: "+919800000203" } }), 0);
  assert.ok(meet.id);
});

test("the sweep fails stale placed rows with no call, and leaves a fresh one alone", async () => {
  const stale = await dueEvent(45);
  await prisma.calendarEvent.update({ where: { id: stale.id }, data: { callbackStatus: "placed" } });
  const fresh = await dueEvent(5);
  await prisma.calendarEvent.update({ where: { id: fresh.id }, data: { callbackStatus: "placed" } });
  await placeDueCallbacks(async () => ({ id: "c" }), console);
  assert.equal(await status(stale.id), "failed");
  assert.equal(await status(fresh.id), "placed");
});

test("leads.csv to= as a date includes that whole day", async () => {
  const c = await mkCustomer("ld-to");
  await prisma.customerMemory.create({ data: { customerId: c.id, category: "lead", key: "lead_captured_at", value: new Date().toISOString() } });
  await prisma.customerProfile.create({ data: { customerId: c.id, name: "Captured Today" } });
  const today = new Date().toISOString().slice(0, 10);
  const res = await app.inject({ method: "GET", url: `/workspaces/${ws}/customers/leads.csv?from=${today}&to=${today}`, headers: adminOf(org) });
  assert.ok(res.body.includes("Captured Today"));
});
