// Phase D: the call log's filters, CSV export and saved views. Needs the database (local Docker Postgres only).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type CallPage, type EmployeeDetail, type SavedCallView, type Workspace } from "@workforce/shared";
import { adminOf, deleteOrgs, memberOf, newOrg, testApp } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof testApp>>;
let ws: string;
let wsB: string;
let ava: string;

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers = adminOf(orgA)) => app.inject({ method, url, headers, payload });

const addCall = (over: object) =>
  prisma.call.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND", status: "COMPLETED", from: "+14155550100", to: "+919800000001", greeting: "Hi", ...over },
  });

const numbersOf = async (query: string) => (await call("GET", `/workspaces/${ws}/calls?${query}`)).json<CallPage>().data.map((c) => c.to).sort();

before(async () => {
  app = await testApp();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  await addCall({ to: "+911", durationSec: 30, leadStatus: "interested", sentiment: "positive", variables: { budget: 50000, plan: "Premium", ready: true }, summary: "=SUM(1)" });
  await addCall({ to: "+912", durationSec: 200, leadStatus: "callback", sentiment: "neutral", variables: { budget: "50000" } });
  const transferred = await addCall({ to: "+913", durationSec: 90, leadStatus: "not_interested" });
  await prisma.callTransfer.create({ data: { organizationId: orgA, workspaceId: ws, callId: transferred.id, to: "+14155550199", status: "COMPLETED" } });
});

after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("the call log filters by lead status, sentiment, transfer, talk time and extracted values", async () => {
  assert.deepEqual(await numbersOf("leadStatus=callback"), ["+912"]);
  assert.deepEqual(await numbersOf("sentiment=positive"), ["+911"]);
  assert.deepEqual(await numbersOf("transferred=true"), ["+913"]);
  assert.deepEqual(await numbersOf("minSec=60&maxSec=120"), ["+913"]);
  // A number stored as a number and as text both match, and so does a boolean.
  assert.deepEqual(await numbersOf("variable=budget%3D50000"), ["+911", "+912"]);
  assert.deepEqual(await numbersOf("variable=ready%3Dtrue"), ["+911"]);
  assert.deepEqual(await numbersOf("variable=plan%3DBasic"), []);
  assert.equal((await call("GET", `/workspaces/${ws}/calls?variable=nonsense`)).statusCode, 400);
});

test("the filtered call log exports as CSV for admins, with variables as columns and formulas defused", async () => {
  const res = await call("GET", `/workspaces/${ws}/calls/export?leadStatus=interested`);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"] as string, /text\/csv/);
  const [header, row, ...rest] = res.payload.trim().split("\r\n");
  assert.equal(rest.length, 0);
  assert.match(header!, /"var_budget","var_plan","var_ready"$/);
  assert.match(row!, /"'=SUM\(1\)"/);
  assert.match(row!, /"50000","Premium","true"$/);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/export`, undefined, memberOf(orgA))).statusCode, 403);
});

test("saved views: members save and list them; only the author or an admin deletes; other organizations never see them", async () => {
  const saved = await call("POST", `/workspaces/${ws}/call-views`, { name: "Hot leads", filters: { leadStatus: "interested", range: "7" } }, memberOf(orgA));
  assert.equal(saved.statusCode, 201, saved.payload);
  const view = saved.json<SavedCallView>();
  assert.deepEqual(view.filters, { leadStatus: "interested", range: "7" });
  assert.equal((await call("POST", `/workspaces/${ws}/call-views`, { name: "Bad", filters: { orgId: "x" } })).statusCode, 400);

  assert.deepEqual((await call("GET", `/workspaces/${ws}/call-views`)).json<SavedCallView[]>().map((v) => v.name), ["Hot leads"]);
  assert.equal((await call("GET", `/workspaces/${wsB}/call-views`, undefined, adminOf(orgB))).json<SavedCallView[]>().length, 0);
  assert.equal((await call("DELETE", `/workspaces/${wsB}/call-views/${view.id}`, undefined, adminOf(orgB))).statusCode, 404);

  const mine = (await call("POST", `/workspaces/${ws}/call-views`, { name: "Admin's", filters: {} })).json<SavedCallView>();
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-views/${mine.id}`, undefined, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-views/${view.id}`)).statusCode, 204, "an admin deletes a member's view");
});
