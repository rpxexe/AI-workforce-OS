// The due-time maths needs nothing; the sweep test needs the dev database.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { blankWorkflow, nodeConfigSchemas, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";
import { lastDue, startScheduledWorkflows } from "./workflow-schedules.ts";

const schedule = (s: Record<string, string>) => nodeConfigSchemas.trigger.parse({ kind: "schedule", ...s });
const at = (iso: string) => new Date(iso);

test("lastDue: hourly, daily and weekly, in the schedule's time zone", () => {
  const now = at("2026-12-23T10:20:00Z"); // a Wednesday; 15:50 in Kolkata (+05:30)
  assert.equal(lastDue(schedule({ every: "hour", time: "00:15" }), now)?.toISOString(), "2026-12-23T10:15:00.000Z");
  assert.equal(lastDue(schedule({ every: "hour", time: "00:30" }), now)?.toISOString(), "2026-12-23T09:30:00.000Z", "not yet this hour");
  // Kolkata's minute 15 of the hour is UTC minute 45.
  assert.equal(lastDue(schedule({ every: "hour", time: "00:15", timezone: "Asia/Kolkata" }), now)?.toISOString(), "2026-12-23T09:45:00.000Z");
  assert.equal(lastDue(schedule({ every: "day", time: "09:00", timezone: "Asia/Kolkata" }), now)?.toISOString(), "2026-12-23T03:30:00.000Z");
  assert.equal(lastDue(schedule({ every: "day", time: "18:00", timezone: "Asia/Kolkata" }), now)?.toISOString(), "2026-12-22T12:30:00.000Z", "yesterday's");
  assert.equal(lastDue(schedule({ every: "week", day: "mon", time: "09:00" }), now)?.toISOString(), "2026-12-21T09:00:00.000Z");
  assert.equal(lastDue(schedule({ every: "week", day: "wed", time: "11:00" }), now)?.toISOString(), "2026-12-16T11:00:00.000Z", "last week's");
  assert.throws(() => schedule({ timezone: "Mars/Olympus" }));
});

const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
/** Records the run as engine.start does: one row, with the fixed id when given. */
const engine = {
  async start(scope: { organizationId: string; workspaceId: string }, workflowId: string, input: Record<string, unknown>, startedBy: string, id?: string) {
    const { publishedVersionId } = await prisma.workflow.findUniqueOrThrow({ where: { id: workflowId } });
    return prisma.workflowExecution.create({ data: { ...(id && { id }), ...scope, workflowId, versionId: publishedVersionId!, input: input as object, currentNodeId: "trigger", startedBy } });
  },
};
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as object, headers: adminOf(org) });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, logger: false });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
});
after(async () => {
  await app.close();
  await deleteOrgs(org);
});

test("the sweep starts a due scheduled workflow once, skips one missed for long, and ignores other triggers", async () => {
  const definition = blankWorkflow();
  definition.nodes[0]!.config = { kind: "schedule", every: "day", time: "09:00", timezone: "UTC" };
  const created = await call("POST", `/workspaces/${ws}/workflows`, { name: "Morning report", definition });
  assert.equal(created.statusCode, 201, created.payload);
  const id = created.json<{ id: string }>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/workflows/${id}/publish`, { version: 1 })).statusCode, 200);
  const manual = (await call("POST", `/workspaces/${ws}/workflows`, { name: "By hand" })).json<{ id: string }>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/workflows/${manual}/publish`, { version: 1 })).statusCode, 200);

  assert.equal(await startScheduledWorkflows(engine, app.log, { now: at("2026-12-23T09:30:00Z"), organizationId: org }), 0, "missed by 30 minutes");
  const now = at("2026-12-23T09:04:00Z");
  assert.equal(await startScheduledWorkflows(engine, app.log, { now, organizationId: org }), 1);
  assert.equal(await startScheduledWorkflows(engine, app.log, { now: at("2026-12-23T09:05:00Z"), organizationId: org }), 0, "once per due time");

  const runs = await prisma.workflowExecution.findMany({ where: { organizationId: org } });
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0]!.workflowId, runs[0]!.startedBy, runs[0]!.input], [id, "schedule", { scheduledFor: "2026-12-23T09:00:00.000Z" }]);
});
