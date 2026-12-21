// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { StatusIncident, StatusPage, StatusSummary } from "@workforce/shared";
import { SESSION_COOKIE, sha256 } from "./platform/auth.ts";
import { claimMinute, runChecks } from "./status/checks.ts";
import { testApp } from "./testing.ts";

let app: Awaited<ReturnType<typeof testApp>>;
// Platform writes carry X-Platform-Request: 1, as the dashboard sends it (CSRF guard).
let headers: Record<string, string> = {};
let adminId = "";
const incidentIds: string[] = [];

before(async () => {
  app = await testApp();
  // A signed-in platform admin, made directly (the login flow has its own tests).
  const token = randomBytes(32).toString("base64url");
  const admin = await prisma.platformAdmin.create({
    data: { email: `status-${randomUUID()}@example.com`, name: "Status test", createdBy: "cli", enrolledAt: new Date() },
  });
  adminId = admin.id;
  await prisma.platformSession.create({ data: { adminId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  headers = { cookie: `${SESSION_COOKIE}=${token}`, "x-platform-request": "1" };
});
after(async () => {
  await prisma.statusIncident.deleteMany({ where: { id: { in: incidentIds } } });
  await prisma.platformAuditLog.deleteMany({ where: { actorId: adminId } });
  await prisma.platformAdmin.deleteMany({ where: { id: adminId } });
  await app.close();
});

test("claimMinute: the first claim of a minute wins, the second loses", async () => {
  // A minute far in the past that no real run claims; cleaned by the 48-hour prune.
  const minute = new Date(Date.UTC(2001, 0, 1, 0, Math.floor(Math.random() * 1440)));
  try {
    assert.equal(await claimMinute(prisma, minute), true);
    assert.equal(await claimMinute(prisma, new Date(minute.getTime() + 30_000)), false);
  } finally {
    await prisma.statusRun.deleteMany({ where: { minute } });
  }
});

test("GET /status and /status/summary: public, cacheable from any origin, no internals", async () => {
  // Real component ids, so these rows are the newest for "webchat" and "email" for a moment; one failing check -> degraded.
  const now = new Date();
  await runChecks(
    [
      { id: "webchat", run: async () => {} },
      { id: "email", run: async () => Promise.reject(new Error("401 sk-live-secret at api.resend.com")) },
    ],
    now,
    { prisma, log: { warn: () => {} } },
  );
  const page = await app.inject({ method: "GET", url: "/status", headers: { origin: "https://example.org" } });
  const summary = await app.inject({ method: "GET", url: "/status/summary", headers: { origin: "https://example.org" } });
  for (const res of [page, summary]) {
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "public, max-age=30");
    assert.equal(res.headers["access-control-allow-origin"], "*");
    assert.ok(!/sk-live|resend\.com|Error/.test(res.body), res.body.slice(0, 300));
  }
  const body = page.json<StatusPage>();
  const email = body.components.find((c) => c.id === "email");
  assert.ok(email && ["degraded", "major_outage"].includes(email.state));
  assert.equal(email.days.length, 90);
  assert.ok(body.components.every((c) => !c.id.startsWith("test_")), "only real components are listed");
  assert.ok(["degraded", "major_outage", "partial_outage"].includes(summary.json<StatusSummary>().status));
});

test("incident admin: signed-out callers are refused", async () => {
  for (const [method, url] of [
    ["GET", "/platform/status/incidents"],
    ["POST", "/platform/status/incidents"],
    ["POST", "/platform/status/incidents/x/updates"],
    ["PATCH", "/platform/status/incidents/x"],
    ["DELETE", "/platform/status/incidents/x"],
  ] as const) {
    const res = await app.inject({ method, url, headers: { "x-platform-request": "1" }, payload: method === "GET" ? undefined : {} });
    assert.equal(res.statusCode, 401, `${method} ${url}`);
  }
});

test("incident admin: create, update, edit and resolve; the component follows; every write is audited", async () => {
  const created = await app.inject({
    method: "POST",
    url: "/platform/status/incidents",
    headers,
    payload: { title: "Calls failing", impact: "major_outage", components: ["voice"], body: "We are looking into it." },
  });
  assert.equal(created.statusCode, 201, created.body);
  const incident = created.json<StatusIncident>();
  incidentIds.push(incident.id);
  assert.equal(incident.status, "investigating");
  assert.equal(incident.updates.length, 1);

  const bad = await app.inject({ method: "POST", url: "/platform/status/incidents", headers, payload: { title: "x", impact: "fine", components: ["voice"], body: "x" } });
  assert.equal(bad.statusCode, 400);

  // With a voice check on record, the open incident's impact decides the component's state.
  await runChecks([{ id: "voice", run: async () => {} }], new Date(), { prisma, log: { warn: () => {} } });
  let page = (await app.inject({ method: "GET", url: "/status" })).json<StatusPage>();
  assert.equal(page.components.find((c) => c.id === "voice")?.state, "major_outage");
  assert.ok(page.active.some((i) => i.id === incident.id));

  const edited = await app.inject({ method: "PATCH", url: `/platform/status/incidents/${incident.id}`, headers, payload: { impact: "degraded" } });
  assert.equal(edited.json<StatusIncident>().impact, "degraded");
  const resolved = await app.inject({
    method: "POST",
    url: `/platform/status/incidents/${incident.id}/updates`,
    headers,
    payload: { status: "resolved", body: "Fixed." },
  });
  assert.equal(resolved.json<StatusIncident>().status, "resolved");
  assert.ok(resolved.json<StatusIncident>().resolvedAt);

  page = (await app.inject({ method: "GET", url: "/status" })).json<StatusPage>();
  assert.ok(!page.active.some((i) => i.id === incident.id));
  assert.ok(page.past.some((i) => i.id === incident.id && i.updates.length === 2));

  const list = await app.inject({ method: "GET", url: "/platform/status/incidents", headers });
  assert.ok(list.json<StatusIncident[]>().some((i) => i.id === incident.id));

  const audit = await prisma.platformAuditLog.findMany({ where: { actorId: adminId }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(
    audit.map((a) => [a.action, a.organizationId]),
    [
      ["status_incident_created", null],
      ["status_incident_edited", null],
      ["status_incident_updated", null],
    ],
  );
});

test("an open incident always shows: its component is listed and the overall state follows it", async () => {
  const created = await app.inject({
    method: "POST",
    url: "/platform/status/incidents",
    headers,
    payload: { title: "WhatsApp delays", impact: "major_outage", components: ["whatsapp"], body: "Messages are delayed." },
  });
  const incident = created.json<StatusIncident>();
  incidentIds.push(incident.id);
  const page = (await app.inject({ method: "GET", url: "/status" })).json<StatusPage>();
  assert.equal(page.components.find((c) => c.id === "whatsapp")?.state, "major_outage");
  assert.equal(page.status, "major_outage");
  assert.equal((await app.inject({ method: "GET", url: "/status/summary" })).json<StatusSummary>().status, "major_outage");

  // Resolving twice keeps the first resolution time.
  const first = await app.inject({ method: "POST", url: `/platform/status/incidents/${incident.id}/updates`, headers, payload: { status: "resolved", body: "Fixed." } });
  await new Promise((r) => setTimeout(r, 20));
  const again = await app.inject({ method: "POST", url: `/platform/status/incidents/${incident.id}/updates`, headers, payload: { status: "resolved", body: "Still fixed." } });
  assert.equal(again.json<StatusIncident>().resolvedAt, first.json<StatusIncident>().resolvedAt);
});

test("incident admin: delete removes the incident and its updates from the status page, audited", async () => {
  const created = await app.inject({
    method: "POST",
    url: "/platform/status/incidents",
    headers,
    payload: { title: "Test incident to delete", impact: "degraded", components: ["voice"], body: "Testing." },
  });
  const incident = created.json<StatusIncident>();
  const res = await app.inject({ method: "DELETE", url: `/platform/status/incidents/${incident.id}`, headers });
  assert.equal(res.statusCode, 204);
  assert.equal(await prisma.statusIncidentUpdate.count({ where: { incidentId: incident.id } }), 0);
  const page = (await app.inject({ method: "GET", url: "/status" })).json<StatusPage>();
  assert.ok(![...page.active, ...page.past].some((i) => i.id === incident.id));
  assert.equal((await app.inject({ method: "DELETE", url: `/platform/status/incidents/${incident.id}`, headers })).statusCode, 404);
  assert.ok(await prisma.platformAuditLog.findFirst({ where: { actorId: adminId, action: "status_incident_deleted" } }));
});
