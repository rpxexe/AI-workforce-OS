// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, nodeConfigSchemas, toolConfigSchemas, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { createToolExecutor, createToolRegistry, defineTool, type ToolScope } from "@workforce/tools";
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
