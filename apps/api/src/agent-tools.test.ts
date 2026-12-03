// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, nodeConfigSchemas, toolConfigSchemas, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { createToolExecutor, createToolRegistry, customerPhone, defineTool, type ToolContext, type ToolScope } from "@workforce/tools";
import { z } from "zod";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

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
  await prisma.toolPermission.create({ data: { employeeId: employee, tool: "end_call", permissions: ["call:end"], config: {}, grantedBy: "test" } });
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
    name: "end_call",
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
  const out = await createToolExecutor(createToolRegistry([probe])).execute({ id: "x", name: "end_call", input: {} }, scope, AbortSignal.timeout(5000));
  assert.equal(out.status, "SUCCEEDED");
  assert.deepEqual(JSON.parse(out.result.content), { channel: "voice", callId: "c1" });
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
