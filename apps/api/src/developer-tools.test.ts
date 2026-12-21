// Needs the dev database. Phase G2: calls, call lists, destinations and numbers in /v1, the MCP server (hosted and the
// stdio relay), its OAuth sign-in, consent for 140 numbers, number health, and team members' phones.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { createClient, WorkforceError } from "@workforce/sdk";
import { API_SCOPES, defaultEmployeeConfig, numberHealth, PUBLIC_ROUTES, type CreatedApiKey, type EmployeeDetail, type MemberPhoneInfo, type PhoneNumberInfo, type Workspace } from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import { twilioProvider, type TelephonyProvider } from "@workforce/telephony";
import type { TTSProvider } from "@workforce/tts";
import { buildApp } from "./app.ts";
import { runCallLists } from "./call-list-sweep.ts";
import { healthOf } from "./number-health.ts";
import { MCP_TOOLS } from "./mcp.ts";
import { redirectAllowed } from "./oauth.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const KEY = "developer-tools-credentials-key-0123456789";
const run = String(Date.now()).slice(-7);
const NUMBER = `+1415${run}`;
const PROMO = `+91140${run}`;
const LEAD = "+919811155501";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let wsB: string;
let ava: string;
let numberId: string;
let promoId: string;
let full: string;

let seq = 0;
const telephony: TelephonyProvider = {
  ...twilioProvider({ accountSid: "ACtest", authToken: "token" }),
  configureNumber: async () => ({ providerNumberId: "PN1" }),
  placeCall: async () => ({ providerCallId: `CA-g2-${run}-${++seq}` }),
  placeBridge: async () => ({ providerCallId: `CA-g2-${run}-${++seq}` }),
};
const stt: STTProvider = { name: "fake-stt", open: () => ({ send() {}, close() {} }), transcribe: async () => "" };
const tts: TTSProvider = { name: "fake-tts", synthesize: async function* () {} };
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: "Hello" };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

const call = (method: string, url: string, payload?: unknown, headers: Record<string, string> = adminOf(orgA)) =>
  app.inject({ method: method as "GET", url, payload: payload as object, headers });
const viaApp: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const res = await app.inject({ method: (init?.method ?? "GET") as "GET", url: url.pathname + url.search, headers: init?.headers as Record<string, string>, payload: init?.body as string | undefined });
  return new Response(res.payload, { status: res.statusCode });
};
const keyWith = async (scopes: readonly string[], org = orgA, workspaceId = ws) => {
  const res = await call("POST", "/developer/api-keys", { name: "G2", workspaceId, scopes }, adminOf(org));
  assert.equal(res.statusCode, 201, res.payload);
  return res.json<CreatedApiKey>().secret;
};
const sdk = (apiKey: string) => createClient({ apiKey, baseUrl: "http://api.test", fetch: viaApp, maxRetries: 0 });
const refused = (status: number) => (err: unknown) => err instanceof WorkforceError && err.status === status;

type Rpc = { result?: Record<string, unknown>; error?: { code: number; message: string } };
const rpc = (method: string, params?: object, secret = full) => call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, { authorization: `Bearer ${secret}` });
type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
const tool = async (name: string, args: object, secret = full) => (await rpc("tools/call", { name, arguments: args }, secret)).json<Rpc>().result as unknown as ToolResult;

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    logger: false,
    credentialsKey: KEY,
    voice: { telephony: [telephony], stt, tts, publicUrl: PUBLIC, secret: "token", credentialsKey: KEY, limits: { idleMs: 60_000, maxCallMs: 600_000 } },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  const add = async (number: string) => {
    const res = await call("POST", `/workspaces/${ws}/phone-numbers`, { number, employeeId: ava });
    assert.equal(res.statusCode, 201, res.payload);
    return res.json<PhoneNumberInfo>().id;
  };
  numberId = await add(NUMBER);
  promoId = await add(PROMO);
  full = await keyWith(API_SCOPES);
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
});

test("calls in /v1: place, read while running and after, filter, scopes, other organizations", async () => {
  const wf = sdk(full);
  const placed = await wf.calls.place(ava, { to: LEAD, metadata: { leadId: "L-1" } });
  assert.equal(placed.from, NUMBER);
  const running = await wf.calls.get(placed.id);
  assert.deepEqual([running.status, running.recorded, running.recordingUrl, running.transcript.length], ["queued", false, null, 0]);

  await prisma.call.update({
    where: { id: placed.id },
    data: {
      status: "COMPLETED",
      durationSec: 30,
      endedAt: new Date(),
      leadStatus: "interested",
      transcript: { create: [{ speaker: "CUSTOMER", text: "Yes, please", offsetMs: 900 }] },
      recording: { create: { organizationId: orgA, workspaceId: ws, content: new Uint8Array([1]), contentType: "audio/basic", sizeBytes: 1, durationMs: 30_000 } },
    },
  });
  const done = await wf.calls.get(placed.id);
  assert.equal(done.transcript[0]?.text, "Yes, please");
  assert.ok(done.recordingUrl?.startsWith(PUBLIC), "a signed recording link");
  const listed = await wf.calls.list({ leadStatus: "interested" });
  assert.deepEqual(listed.data.map((c) => c.id), [placed.id]);
  assert.ok(!("transcript" in listed.data[0]!), "lists leave transcripts out");
  assert.equal((await wf.calls.list({ direction: "inbound" })).data.length, 0);

  await assert.rejects(sdk(await keyWith(["calls:write"])).calls.list(), refused(403));
  await assert.rejects(sdk(await keyWith(["calls:read"])).calls.place(ava, { to: LEAD }), refused(403));
  const other = sdk(await keyWith(API_SCOPES, orgB, wsB));
  await assert.rejects(other.calls.get(placed.id), refused(404));
  await assert.rejects(other.calls.place(ava, { to: LEAD }), refused(404));
  assert.equal((await other.phoneNumbers.list()).data.length, 0);
});

test("call lists and destinations in /v1", async () => {
  const wf = sdk(full);
  const list = await wf.callLists.create({ name: "API list", employeeId: ava, rows: [{ phone: "+919811155511" }, { phone: "+919811155511" }, { phone: "nope" }] });
  assert.deepEqual([list.status, list.total, list.pending, list.counts.SKIPPED], ["DRAFT", 3, 1, 2]);
  assert.equal((await wf.callLists.start(list.id)).status, "RUNNING");
  assert.equal((await wf.callLists.pause(list.id)).status, "PAUSED");
  await assert.rejects(wf.callLists.pause(list.id), refused(409));
  assert.equal((await wf.callLists.cancel(list.id)).status, "CANCELED");
  assert.equal((await wf.callLists.get(list.id)).status, "CANCELED");

  const made = await wf.destinations.create(ava, { name: "Hook", config: { type: "webhook", url: "https://203.0.113.10/calls" } });
  assert.match(made.secret ?? "", /^whsec_/);
  assert.ok(!JSON.stringify(await wf.destinations.list(ava)).includes(made.secret!), "the secret is shown once");
  const slack = await wf.destinations.create(ava, { name: "Slack", config: { type: "slack", url: "https://hooks.slack.com/services/T0/B0/verysecret" } });
  assert.ok(!JSON.stringify(slack).includes("verysecret"));
  const other = sdk(await keyWith(API_SCOPES, orgB, wsB));
  await assert.rejects(other.destinations.delete(ava, made.destination.id), refused(404));
  await assert.rejects(other.callLists.start(list.id), refused(404));
  assert.deepEqual(await wf.destinations.delete(ava, made.destination.id), { deleted: true });
  assert.equal((await wf.destinations.list(ava)).data.length, 1);
});

test("140 numbers call only people with consent on record", async (t) => {
  const wf = sdk(full);
  const promo = { to: LEAD, phoneNumberId: promoId };
  await assert.rejects(wf.calls.place(ava, promo), refused(403));
  await assert.rejects(wf.calls.bridge({ phoneNumberId: promoId, salesperson: "+919811155502", lead: LEAD }), refused(403));
  assert.deepEqual(await wf.callConsents.add({ phones: [LEAD, LEAD], source: "Website form" }), { added: 1 });
  assert.deepEqual(await wf.callConsents.add({ phones: [LEAD], source: "Again" }), { added: 0 });
  assert.equal((await wf.calls.place(ava, promo)).from, PROMO);
  await wf.callConsents.withdraw(LEAD);
  await assert.rejects(wf.calls.place(ava, promo), refused(403));
  await wf.calls.place(ava, { to: LEAD, phoneNumberId: numberId }); // other numbers are not affected

  // In a call list, one contact without consent fails alone and the list goes on.
  await wf.callConsents.add({ phones: ["+919811155522"], source: "Paper form" });
  const list = await wf.callLists.create({ name: "Promo", employeeId: ava, phoneNumberIds: [promoId], maxConcurrent: 5, rows: [{ phone: "+919811155521" }, { phone: "+919811155522" }] });
  await wf.callLists.start(list.id);
  const noon = new Date(); // a weekday at noon UTC, inside the default working hours
  noon.setUTCHours(12, 0, 0, 0);
  while ([0, 6].includes(noon.getUTCDay())) noon.setUTCDate(noon.getUTCDate() + 1);
  // Only this organization's list may be dialed: the sweep covers the whole database.
  const place = async (scope: { organizationId: string; workspaceId: string }, employeeId: string, body: { to: string; phoneNumberId?: string }) => {
    if (scope.organizationId !== orgA) throw Object.assign(new Error("not this test's"), { statusCode: 500 });
    return wf.calls.place(employeeId, { to: body.to, phoneNumberId: body.phoneNumberId }).catch((err: WorkforceError) => {
      throw Object.assign(new Error(err.message), { statusCode: err.status });
    });
  };
  const foreign = await prisma.callList.count({ where: { status: "RUNNING", organizationId: { not: orgA } } });
  if (foreign > 0) return t.diagnostic("sweep part skipped: another organization has a running list on this database");
  await runCallLists(place, { error: () => {} }, { now: noon });
  const rows = await prisma.callListEntry.findMany({ where: { callListId: list.id }, orderBy: { row: "asc" } });
  assert.deepEqual(rows.map((r) => r.status), ["FAILED", "CALLING"]);
  assert.match(rows[0]?.error ?? "", /no consent on record/);
  assert.equal((await wf.callLists.get(list.id)).status, "RUNNING");
  await wf.callLists.cancel(list.id);
});

test("number health: the answer rate of calls that rang, unknown until there are enough", async () => {
  assert.deepEqual(numberHealth(19, 19), { calls: 19, answerRate: null, level: "unknown" });
  assert.deepEqual([numberHealth(20, 6), numberHealth(20, 3), numberHealth(20, 2)].map((h) => h.level), ["good", "watch", "poor"]);
  const from = `+1628${run}`;
  const base = { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND" as const, from, to: LEAD, greeting: "" };
  await prisma.call.createMany({
    data: [
      ...Array.from({ length: 5 }, () => ({ ...base, status: "COMPLETED" as const, durationSec: 20 })),
      ...Array.from({ length: 5 }, () => ({ ...base, status: "COMPLETED" as const, durationSec: 5, answeredBy: "machine" })),
      ...Array.from({ length: 15 }, () => ({ ...base, status: "NO_ANSWER" as const })),
      ...Array.from({ length: 5 }, () => ({ ...base, status: "FAILED" as const })),
      ...Array.from({ length: 5 }, () => ({ ...base, status: "COMPLETED" as const, durationSec: 60, mode: "bridge" })),
    ],
  });
  assert.deepEqual((await healthOf(orgA, [from])).get(from), { calls: 25, answerRate: 20, level: "watch" });
  assert.equal((await healthOf(orgB, [from])).get(from)?.calls, 0, "another organization's calls do not count");
});

test("every /v1 route is an MCP tool, and no tool's fields clash", () => {
  assert.equal(MCP_TOOLS.size, Object.keys(PUBLIC_ROUTES).length - 2);
  for (const [name, { spec }] of MCP_TOOLS) {
    assert.match(name, /^[a-z_]{1,64}$/);
    const fields = [spec.params, spec.query, spec.body].flatMap((s) => Object.keys(s?.shape ?? {}));
    assert.equal(new Set(fields).size, fields.length, `${name} has two fields with one name`);
  }
});

test("MCP: handshake, tools by scope, calls through the API's own checks", async () => {
  const init = (await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })).json<Rpc>();
  assert.equal(init.result?.protocolVersion, "2025-06-18");
  assert.equal((await rpc("initialize", { protocolVersion: "1999-01-01" })).json<Rpc>().result?.protocolVersion, "2025-11-25");
  const note = await call("POST", "/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, { authorization: `Bearer ${full}` });
  assert.deepEqual([note.statusCode, note.payload], [202, ""]);
  assert.equal((await call("GET", "/mcp")).statusCode, 405);

  const reader = await keyWith(["employees:read"]);
  const tools = ((await rpc("tools/list", {}, reader)).json<Rpc>().result as { tools: { name: string }[] }).tools.map((t) => t.name);
  assert.deepEqual(tools.sort(), ["get_employee", "get_employee_providers", "get_employee_settings", "list_demo_links", "list_destination_deliveries", "list_destinations", "list_employee_tools", "list_employees", "list_voices"]);

  const found = await tool("get_employee", { id: ava });
  assert.equal(found.structuredContent?.name, "Ava");
  assert.equal((await tool("list_calls", { limit: 1 })).structuredContent?.nextCursor === undefined, false);
  // Refusals are the API's: scope, validation, not found.
  const denied = await tool("place_call", { id: ava, to: LEAD }, reader);
  assert.ok(denied.isError);
  assert.match(denied.content[0]!.text, /calls:write/);
  assert.match((await tool("place_call", { id: ava, to: "12" })).content[0]!.text, /international format/);
  assert.match((await tool("get_employee", { id: "../calls" })).content[0]!.text, /not found/i, "an id cannot reach another route");
  assert.match((await tool("get_employee", {})).content[0]!.text, /id is required/);
  assert.equal((await rpc("tools/call", { name: "stream_message", arguments: {} })).json<Rpc>().error?.code, -32602);

  for (const res of [await rpc("tools/list", {}, "nope"), await rpc("tools/call", { name: "list_employees", arguments: {} }, "nope")]) {
    assert.equal(res.statusCode, 401);
    assert.match(String(res.headers["www-authenticate"]), /resource_metadata="https:\/\/voice\.example\.test\/\.well-known/);
  }
});

test("OAuth: register, approve as an admin, exchange once with PKCE, use and revoke", async () => {
  assert.deepEqual(
    ["https://a.test/cb", "http://localhost:3333/cb", "http://127.0.0.1/cb", "cursor://anysphere.cursor-mcp/oauth/callback", "http://a.test/cb", "javascript:alert(1)", "data:text/html,x", "https://u:p@a.test/", "nope"].map(redirectAllowed),
    [true, true, true, true, false, false, false, false, false],
  );
  const meta = (await call("GET", "/.well-known/oauth-authorization-server", undefined, {})).json<Record<string, string>>();
  assert.equal(meta.token_endpoint, `${PUBLIC}/oauth/token`);
  const redirectUri = "http://localhost:3333/callback";
  assert.equal((await call("POST", "/oauth/register", { client_name: "Bad", redirect_uris: ["javascript:alert(1)"] }, {})).statusCode, 400);
  const registered = await call("POST", "/oauth/register", { client_name: "Claude", redirect_uris: [redirectUri] }, {});
  assert.equal(registered.statusCode, 201, registered.payload);
  const clientId = registered.json<{ client_id: string }>().client_id;

  const verifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
  const approval = { clientId, redirectUri, codeChallenge, state: "s&1", workspaceId: ws, scopes: ["employees:read"] };
  const approve = async (change: object = {}, headers = adminOf(orgA)) => call("POST", "/oauth/approve", { ...approval, ...change }, headers);
  assert.equal((await approve({}, memberOf(orgA))).statusCode, 403);
  assert.equal((await approve({ workspaceId: wsB })).statusCode, 404, "another organization's workspace");
  assert.equal((await approve({ redirectUri: "http://localhost:3334/callback" })).statusCode, 400);
  assert.equal((await approve({ clientId: `x${clientId}` })).statusCode, 400);
  const codeFrom = async () => {
    const to = new URL((await approve()).json<{ redirectTo: string }>().redirectTo);
    assert.equal(to.searchParams.get("state"), "s&1");
    return to.searchParams.get("code")!;
  };
  const exchange = (code: string, change: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: "/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, ...change }).toString(),
    });
  const burned = await codeFrom();
  assert.equal((await exchange(burned, { code_verifier: "w".repeat(43) })).json<{ error: string }>().error, "invalid_grant");
  assert.equal((await exchange(burned)).statusCode, 400, "a failed try burns the code");
  const code = await codeFrom();
  const both = await Promise.all([exchange(code), exchange(code)]);
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 400], "a code works once");
  const token = both.find((r) => r.statusCode === 200)!.json<{ access_token: string; scope: string }>();
  assert.equal(token.scope, "employees:read");
  assert.equal((await tool("get_employee", { id: ava }, token.access_token)).structuredContent?.name, "Ava");
  const key = await prisma.apiKey.findFirstOrThrow({ where: { organizationId: orgA, name: "Claude" } });
  assert.ok(key.expiresAt && key.expiresAt.getTime() > Date.now() + 89 * 86_400_000);
  await prisma.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
  assert.equal((await rpc("ping", {}, token.access_token)).statusCode, 401);
});

test("the stdio relay passes messages to the hosted server", async () => {
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address() as { port: number };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../packages/mcp/src/index.ts", import.meta.url))], {
    env: { ...process.env, WORKFORCE_API_KEY: full, WORKFORCE_BASE_URL: `http://127.0.0.1:${address.port}` },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ask = async (line: string) => {
    child.stdin.write(`${line}\n`);
    return JSON.parse((await lines.next()).value as string) as Rpc & { id: unknown };
  };
  try {
    // The notification gets no line of its own, so the next line is the ping's.
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    assert.deepEqual(await ask(JSON.stringify({ jsonrpc: "2.0", id: "p", method: "ping" })), { jsonrpc: "2.0", id: "p", result: {} });
    assert.equal((await ask("{broken")).error?.code, -32700);
  } finally {
    child.kill();
  }
});

test("members set their own phone, admins anyone's, per organization", async () => {
  const put = (user: string, phone: string | null, headers: Record<string, string>) => call("PUT", `/member-phones/${user}`, { phone }, headers);
  assert.equal((await put("user_member", "+919811155531", memberOf(orgA))).statusCode, 200);
  assert.equal((await put("user_admin", "+919811155532", memberOf(orgA))).statusCode, 403);
  assert.equal((await put("user_admin", "12", adminOf(orgA))).statusCode, 400);
  assert.equal((await put("user_other", "+919811155533", adminOf(orgA))).json<MemberPhoneInfo[]>().length, 2);
  assert.equal((await put("user_other", null, adminOf(orgA))).json<MemberPhoneInfo[]>().length, 1);
  assert.deepEqual((await call("GET", "/member-phones", undefined, adminOf(orgB))).json(), []);
});
