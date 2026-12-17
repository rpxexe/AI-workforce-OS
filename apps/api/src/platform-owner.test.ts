// Needs the database from .env to be running.
// Owners and staff in the platform area: who may change what, default providers (code asked, tested before saved, key never
// sent back, used without a restart, never free), prices, and the AI pause.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { AIProviderError, type ProviderSettings } from "@workforce/ai-provider";
import type { EmailProvider } from "@workforce/channels";
import { Prisma, prisma } from "@workforce/database";
import { sealKey } from "@workforce/providers";
import { defaultEmployeeConfig, type PlatformAdminInfo, type PlatformDefaults, type PlatformMe, type Workspace } from "@workforce/shared";
import type { TelephonyProvider } from "@workforce/telephony";
import { buildApp } from "./app.ts";
import { meter } from "./billing/meter.ts";
import { setOwner } from "./platform/cli.ts";
import { base32, currentStep, SESSION_COOKIE, sha256, totp } from "./platform/auth.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const KEY = "platform-owner-test-key-0123456789abcdef";
const VENDOR_KEY = "sk-vendor-secret-1234567890";
const org = newOrg();
const run = randomUUID().slice(0, 8);
/** Every provider built: its kind, model and key. "broken" never answers. */
const built: (ProviderSettings & { kind: string })[] = [];
/** What vendors were asked over the network, and what the bucket holds. */
const asked: { method: string; url: string; auth: string; body: string }[] = [];
const bucket = new Map<string, Buffer>();
const vectors = (n: number) => ({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0)) })), usage: { prompt_tokens: 1000 * n } });
const vendor = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers);
  asked.push({ method, url, auth: headers.get("authorization") ?? "", body: typeof init?.body === "string" || init?.body instanceof URLSearchParams ? String(init.body) : "" });
  if (url.includes("r2.cloudflarestorage.com")) {
    const key = new URL(url).pathname;
    if (method === "PUT") bucket.set(key, Buffer.from(init!.body as Uint8Array));
    if (method === "DELETE") bucket.delete(key);
    if (method !== "GET" || !bucket.has(key)) return new Response(method === "GET" && !url.includes("?") ? "<Error/>" : "<ListBucketResult/>", { status: method === "GET" && !url.includes("?") ? 404 : 200 });
    return new Response(new Uint8Array(bucket.get(key)!));
  }
  if (url.endsWith("/embeddings")) return Response.json(vectors((JSON.parse(String(init?.body)) as { input: string[] }).input.length));
  // Twilio has the first number, Plivo the rest.
  if (url.includes("IncomingPhoneNumbers.json")) return Response.json({ incoming_phone_numbers: url.includes("15550009901") ? [{ sid: "PN1" }] : [] });
  if (url === "https://api.resend.com/emails") return Response.json({ id: `re_${asked.length}` });
  return Response.json({ data: [{ id: "gpt-x" }], models: [], app_id: "app1" });
}) as typeof fetch;
/** .env's phone accounts. */
const envPhones: TelephonyProvider[] = [];
/** Emails sent through .env's account. */
const envMail: { to: string; subject?: string }[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let employee: string;
type Admin = { id: string; email: string; secret: string; headers: Record<string, string> };
let owner: Admin, other: Admin, staff: Admin;
// The tables below hold one setting for the whole database, so what development has there is put back at the end.
let kept: { providers: Prisma.PlatformProviderGetPayload<object>[]; settings: Prisma.PlatformSettingsGetPayload<object> | null };
const clear = () => Promise.all([prisma.platformProvider.deleteMany(), prisma.platformSettings.deleteMany()]);

async function admin(name: string, role: "OWNER" | "STAFF"): Promise<Admin> {
  const secret = base32(randomBytes(20));
  const token = randomBytes(32).toString("base64url");
  const row = await prisma.platformAdmin.create({
    data: {
      email: `${name}-${run}@test.example`,
      name,
      role,
      createdBy: "cli",
      enrolledAt: new Date(),
      totpSecretSealed: sealKey(secret, KEY),
      sessions: { create: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3_600_000) } },
    },
  });
  return { id: row.id, email: row.email, secret, headers: { cookie: `${SESSION_COOKIE}=${token}`, "x-platform-request": "1" } };
}
/** A code not used yet: the last accepted step is moved back. */
const code = async (a: Admin) => {
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { totpLastStep: currentStep() - 2 } });
  return totp(a.secret, currentStep());
};
const call = (who: { headers: Record<string, string> }, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: who.headers, ...(payload !== undefined && { payload: payload as object }) });
const tenant = { headers: adminOf(org) };
const chat = async () => (await call(tenant, "POST", `/workspaces/${ws}/employees/${employee}/messages`, { message: "Hello" })).body;
const errorOf = (res: { json: () => unknown }) => (res.json() as { error: string }).error;

const openai = (over: Record<string, unknown> = {}) => ({
  providerId: "openai",
  credentials: { apiKey: VENDOR_KEY },
  configuration: { defaultModel: "gpt-x", models: [{ id: "gpt-x", contextTokens: null, inputPricePerM: 2, outputPricePerM: 10, tools: true }] },
  ...over,
});

before(async () => {
  kept = { providers: await prisma.platformProvider.findMany(), settings: await prisma.platformSettings.findUnique({ where: { id: "app" } }) };
  await clear();
  app = await buildApp({
    authenticate: headerAuth,
    logger: false,
    credentialsKey: "credentials-test-key-0123456789abcdef",
    platform: { keys: { current: KEY }, defaults: true },
    byoProvider: (kind, settings) => {
      built.push({ kind, ...settings });
      return {
        name: kind,
        model: settings.model!,
        async *stream() {
          if (settings.model === "broken") throw new AIProviderError("invalid", `no such model for ${settings.apiKey}`);
          yield { type: "text", text: `from ${settings.model}` };
          yield { type: "done", inputTokens: 1000, outputTokens: 100 };
        },
      };
    },
    providerFetch: { vendor },
    voice: { publicUrl: "https://voice.example.test", secret: "stream-secret", telephony: envPhones, stt: null, tts: null },
    whatsapp: [],
    embedder: { name: "old", model: `old-${run}`, embed: async (texts) => vectors(texts.length).data.map((d) => d.embedding) },
    email: {
      from: "env@example.test",
      resend: {
        kind: "email",
        send: async ({ to, subject }: { to: string; subject?: string }) => (envMail.push({ to, subject }), { providerMessageId: randomUUID(), attempts: 1 }),
        readWebhook: async () => null,
      } as unknown as EmailProvider,
    },
  });
  [owner, other, staff] = [await admin("owner", "OWNER"), await admin("other", "OWNER"), await admin("staff", "STAFF")];
  ws = (await call(tenant, "GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  employee = (await call(tenant, "POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig(), name: "Ava", role: "Support" })).json<{ id: string }>().id;
});

after(async () => {
  await prisma.$executeRaw`DELETE FROM "Embedding" WHERE "model" LIKE ${`%${run}`}`;
  await clear();
  if (kept.providers.length) await prisma.platformProvider.createMany({ data: kept.providers as Prisma.PlatformProviderCreateManyInput[] });
  if (kept.settings) await prisma.platformSettings.create({ data: { ...kept.settings, prices: kept.settings.prices ?? Prisma.DbNull, tax: kept.settings.tax ?? Prisma.DbNull } });
  await deleteOrgs(org);
  const ids = [owner, other, staff, ...bosses].map((a) => a.id);
  await prisma.platformAuditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { organizationId: org }, { actorId: "cli", detail: { path: ["email"], string_contains: run } }] } });
  await prisma.platformAdmin.deleteMany({ where: { OR: [{ id: { in: ids } }, { email: { contains: run } }] } });
  await app.close();
});

test("staff see everything here but change only what an owner allowed; the server says no, not only the page", async () => {
  const me = (await call(staff, "GET", "/platform/auth/me")).json<PlatformMe>().admin;
  assert.deepEqual([me.role, me.permissions], ["STAFF", ["incidents"]]);
  assert.equal((await call(staff, "GET", "/platform/defaults")).statusCode, 200);
  const ownerOnly: ["POST" | "PUT" | "DELETE", string, unknown][] = [
    ["PUT", "/platform/defaults/providers/llm", { ...openai(), code: await code(staff) }],
    ["POST", "/platform/defaults/providers/llm/test", openai()],
    ["DELETE", "/platform/defaults/providers/llm", { code: "123456" }],
    ["PUT", "/platform/defaults/prices", { prices: null, code: "123456" }],
    ["PUT", "/platform/defaults/controls", { signupsOpen: false, aiPaused: true, code: "123456" }],
    ["POST", "/platform/admins", { email: `x-${run}@test.example`, name: "X" }],
    ["POST", `/platform/admins/${owner.id}/reset-2fa`, undefined],
    ["POST", `/platform/admins/${owner.id}/disable`, undefined],
    ["DELETE", `/platform/admins/${staff.id}`, undefined],
    ["POST", `/platform/admins/${staff.id}/enable`, undefined],
    ["PUT", `/platform/admins/${staff.id}/permissions`, { permissions: ["limits", "suspend"] }],
    ["POST", `/platform/admins/${staff.id}/marketplace-reviewer`, { enabled: true }],
    ["DELETE", `/platform/organizations/${org}`, { confirmName: "x" }],
    ["PUT", `/platform/organizations/${org}/limits`, { overrides: { employees: 5 } }],
    ["POST", `/platform/organizations/${org}/suspend`, { reason: "x" }],
    ["POST", `/platform/organizations/${org}/reinstate`, undefined],
  ];
  for (const [method, url, body] of ownerOnly) assert.equal((await call(staff, method, url, body)).statusCode, 403, `${method} ${url}`);
  // Allowed by default, so it gets past the guard to the body check.
  assert.equal((await call(staff, "POST", "/platform/status/incidents", {})).statusCode, 400);

  assert.equal((await call(owner, "PUT", `/platform/admins/${staff.id}/permissions`, { permissions: ["nope"] })).statusCode, 400);
  assert.equal((await call(owner, "PUT", `/platform/admins/${staff.id}/permissions`, { permissions: ["limits"] })).statusCode, 200);
  assert.equal((await call(staff, "PUT", `/platform/organizations/${org}/limits`, { overrides: { employees: 5 } })).statusCode, 200, "applies to the next request");
  assert.equal((await call(staff, "POST", `/platform/organizations/${org}/suspend`, { reason: "x" })).statusCode, 403);
  assert.equal((await call(staff, "POST", "/platform/status/incidents", {})).statusCode, 403, "taken away");
});

test("owners are named and removed on the server only, and one always stays", async () => {
  for (const path of ["reset-2fa", "disable", "enable"]) assert.equal((await call(owner, "POST", `/platform/admins/${other.id}/${path}`)).statusCode, 400, path);
  assert.equal((await call(owner, "PUT", `/platform/admins/${other.id}/permissions`, { permissions: [] })).statusCode, 400);
  const quiet = () => {};
  await assert.rejects(setOwner(["make-owner", "--email", `nobody-${run}@test.example`], quiet), /not a platform admin/);
  await assert.rejects(setOwner(["make-owner", "--email", owner.email], quiet), /already an owner/);
  await setOwner(["make-owner", "--email", staff.email.toUpperCase()], quiet);
  const role = async () => (await call(owner, "GET", "/platform/admins")).json<PlatformAdminInfo[]>().find((a) => a.id === staff.id)?.role;
  assert.equal(await role(), "OWNER");
  await setOwner(["remove-owner", "--email", staff.email], quiet);
  assert.equal(await role(), "STAFF");
  const others = { role: "OWNER", id: { not: owner.id } } as const;
  const before = (await prisma.platformAdmin.findMany({ where: others, select: { id: true } })).map((a) => a.id);
  await prisma.platformAdmin.updateMany({ where: others, data: { role: "STAFF" } });
  try {
    await assert.rejects(setOwner(["remove-owner", "--email", owner.email], quiet), /only owner/);
  } finally {
    await prisma.platformAdmin.updateMany({ where: { id: { in: before } }, data: { role: "OWNER" } });
  }
});

test("an owner deletes a staff admin: signed out at once, their past actions keep their email; never another owner", async () => {
  const leaver = await admin("leaver", "STAFF");
  await prisma.platformAuditLog.create({ data: { actorId: leaver.id, action: "logout" } });
  assert.equal((await call(owner, "DELETE", `/platform/admins/${other.id}`)).statusCode, 400);
  assert.equal((await call(owner, "DELETE", `/platform/admins/${owner.id}`)).statusCode, 400);
  assert.equal((await call(owner, "DELETE", `/platform/admins/${leaver.id}`)).statusCode, 200);
  assert.equal((await call(leaver, "GET", "/platform/admins")).statusCode, 401);
  assert.equal((await call(owner, "DELETE", `/platform/admins/${leaver.id}`)).statusCode, 404);
  const log = (await call(owner, "GET", "/platform/audit")).json<{ data: { actorId: string; actorEmail: string | null }[] }>().data;
  assert.equal(log.find((r) => r.actorId === leaver.id)?.actorEmail, `${leaver.email} (deleted)`);
  await prisma.platformAuditLog.deleteMany({ where: { actorId: leaver.id } });
});

test("a default model: needs a price, a passing test and a fresh code; then answers customers at once, billed with the markup", async () => {
  const url = "/platform/defaults/providers/llm";
  const put = async (body: object, c?: string) => call(owner, "PUT", url, { ...body, code: c ?? (await code(owner)) });
  const unpriced = await put(openai({ configuration: { defaultModel: "gpt-x" } }));
  assert.equal(unpriced.statusCode, 400);
  assert.match(unpriced.body, /configuration\.models.*free/);
  const broken = await put(openai({ configuration: { defaultModel: "broken", models: [{ id: "broken", inputPricePerM: 1, outputPricePerM: 1 }] } }));
  assert.equal(broken.statusCode, 400);
  assert.match(errorOf(broken), /Nothing was changed/);
  assert.ok(!broken.body.includes(VENDOR_KEY), "the provider's error does not carry the key");
  assert.equal((await put(openai(), "000000")).statusCode, 401);
  assert.equal(await prisma.platformProvider.count(), 0);

  const used = await code(owner);
  const ok = await put(openai(), used);
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal((await put(openai(), used)).statusCode, 401, "a code works once");
  const llm = ok.json<PlatformDefaults>().providers.find((p) => p.type === "llm")!;
  assert.deepEqual([llm.source, llm.providerId, llm.model, llm.updatedBy, llm.problem], ["saved", "openai", "gpt-x", owner.email, null]);
  for (const who of [owner, staff]) assert.ok(!(await call(who, "GET", "/platform/defaults")).body.includes(VENDOR_KEY));
  const row = await prisma.platformProvider.findUniqueOrThrow({ where: { type_place: { type: "llm", place: "openai" } } });
  assert.ok(!JSON.stringify(row).includes(VENDOR_KEY), "sealed in the database");
  const log = await prisma.platformAuditLog.findFirstOrThrow({ where: { actorId: owner.id, action: "default_provider_changed" } });
  assert.ok(!JSON.stringify(log).includes(VENDOR_KEY));

  const prices = { markup: 0.5, sttPerMinute: 0.01, ttsPer1kChars: 0.1, callPerMinute: 0.02, webCallPerMinute: 0, bridgePerMinute: null, emailPerSend: 0.001, smsPerSend: 0.003, whatsappTemplatePerSend: null };
  assert.equal((await call(owner, "PUT", "/platform/defaults/prices", { prices: { ...prices, markup: -1 }, code: await code(owner) })).statusCode, 400);
  assert.equal((await call(owner, "PUT", "/platform/defaults/prices", { prices, code: await code(owner) })).statusCode, 200);

  // Staff learn which provider is in use, and nothing about money.
  const seen = await call(staff, "GET", "/platform/defaults");
  const view = seen.json<PlatformDefaults>();
  assert.deepEqual([view.prices, view.controls, view.others, view.providers.find((p) => p.type === "llm")!.providerId], [null, null, [], "openai"]);
  assert.ok(!/PricePerM|costPerUnit|markup/.test(seen.body), "no prices");
  const audit = async (who: Admin) => (await call(who, "GET", "/platform/audit?category=settings")).body;
  assert.match(await audit(owner), /markup/);
  assert.match(await audit(staff), /prices_changed/);
  assert.ok(!/markup/.test(await audit(staff)));

  assert.match(await chat(), /from gpt-x/);
  assert.deepEqual([built.at(-1)!.kind, built.at(-1)!.apiKey], ["openai", VENDOR_KEY]);
  // 1,000 tokens in at $2 and 100 out at $10 per million: $0.003, plus half.
  for (let i = 0; i < 40 && !(await prisma.aiUsage.count({ where: { organizationId: org, task: "chat" } })); i++) await new Promise((r) => setTimeout(r, 50));
  await call(tenant, "GET", "/billing");
  const event = await prisma.usageEvent.findFirstOrThrow({ where: { organizationId: org, kind: "provider", costUsd: { gt: 0.0029, lt: 0.0031 } } });
  assert.ok(Math.abs(event.amountUsd! - 0.0045) < 1e-9, `billed ${event.amountUsd}`);

  // A model the provider has no price for (a customer picked it from the provider before) is answered by the default.
  await prisma.aiModelPolicy.create({ data: { organizationId: org, task: "default", primary: { credentialId: null, model: "vendor/old" }, fallbacks: [], allowedProviders: [], strategy: "ordered", updatedBy: "user_admin" } });
  assert.match(await chat(), /from gpt-x/);
  await prisma.aiModelPolicy.deleteMany({ where: { organizationId: org } });
});

test("the saved key is reused for a new model, never for a new address", async () => {
  const url = "/platform/defaults/providers/llm";
  const custom = { providerId: "openai_compatible", configuration: { ...openai().configuration, baseUrl: "https://93.184.216.34/v1" } };
  // Straight into the table: the form would ask that address for its models.
  const before = await prisma.platformProvider.findUniqueOrThrow({ where: { type_place: { type: "llm", place: "openai" } } });
  await prisma.platformProvider.update({ where: { type_place: { type: "llm", place: "openai" } }, data: { providerId: custom.providerId, configuration: custom.configuration as never } });
  const moved = await call(owner, "POST", `${url}/test`, { ...custom, configuration: { ...custom.configuration, baseUrl: "https://attacker.example/v1" } });
  assert.deepEqual([moved.statusCode, /Enter the key again/.test(errorOf(moved))], [400, true]);
  await prisma.platformProvider.update({ where: { type_place: { type: "llm", place: "openai" } }, data: { providerId: before.providerId, configuration: before.configuration as never } });

  const next = { providerId: "openai", configuration: { defaultModel: "gpt-y", models: [{ id: "gpt-y", inputPricePerM: 1, outputPricePerM: 1 }] } };
  const res = await call(owner, "PUT", url, { ...next, code: await code(owner) });
  assert.equal(res.statusCode, 200, res.body);
  assert.match(await chat(), /from gpt-y/);
  assert.equal(built.at(-1)!.apiKey, VENDOR_KEY);
});

test("speech: recordings-only and unpriced providers are refused", async () => {
  const whisper = await call(owner, "POST", "/platform/defaults/providers/stt/test", { providerId: "openai_whisper", credentials: { apiKey: "k" }, configuration: { costPerUnit: 1 } });
  assert.match(errorOf(whisper), /phone calls would stop working/);
  for (const costPerUnit of [undefined, 0]) {
    const res = await call(owner, "POST", "/platform/defaults/providers/stt/test", { providerId: "deepgram", credentials: { apiKey: "k" }, configuration: { costPerUnit } });
    assert.equal(res.statusCode, 400);
    assert.match(res.body, /configuration\.costPerUnit/);
  }
});

test("pausing AI stops answers everywhere, not the rest of the app; without a saved provider .env is back", async () => {
  const controls = async (aiPaused: boolean) => call(owner, "PUT", "/platform/defaults/controls", { signupsOpen: true, aiPaused, code: await code(owner) });
  assert.equal((await controls(true)).statusCode, 200);
  const count = built.length;
  assert.match(await chat(), /paused/);
  assert.equal(built.length, count, "no model was asked");
  assert.equal((await call(tenant, "POST", "/workspaces", { name: `Second ${run}` })).statusCode, 201);
  assert.equal((await controls(false)).statusCode, 200);
  assert.match(await chat(), /from gpt-y/);

  const gone = await call(owner, "DELETE", "/platform/defaults/providers/llm", { code: await code(owner) });
  assert.equal(gone.statusCode, 200, gone.body);
  assert.notEqual(gone.json<PlatformDefaults>().providers.find((p) => p.type === "llm")!.source, "saved");
  const actions = (await prisma.platformAuditLog.findMany({ where: { actorId: owner.id }, select: { action: true } })).map((a) => a.action);
  for (const a of ["default_provider_changed", "default_provider_removed", "prices_changed", "app_controls_changed", "admin_permissions_changed"]) assert.ok(actions.includes(a), a);
});

/** Who changes things below: another owner for each test, as one may try ten providers a minute. */
let boss: Admin;
const bosses: Admin[] = [];
beforeEach(async () => void bosses.push((boss = await admin(`boss${bosses.length}`, "OWNER"))));

const save = async (type: string, body: object) => call(boss, "PUT", `/platform/defaults/providers/${type}`, { ...body, code: await code(boss) });
const drop = async (type: string, id?: string) => call(boss, "DELETE", `/platform/defaults/providers/${type}`, { id, code: await code(boss) });
const until = async (done: () => Promise<boolean> | boolean, what: string) => {
  for (let i = 0; i < 200; i++) if (await done()) return;
  else await new Promise((r) => setTimeout(r, 50));
  throw new Error(`Timed out waiting for ${what}`);
};

test("phone accounts: new numbers go to the default, numbers in use keep the account they are on", async () => {
  const twilio = (accountSid: string, authToken = "tok") => ({ providerId: "twilio", credentials: { accountSid, authToken }, configuration: {} });
  const add = (number: string) => call(tenant, "POST", `/workspaces/${ws}/phone-numbers`, { number, employeeId: employee });
  const [first, second] = ["+15550009901", "+15550009902"];
  assert.equal((await add(first)).statusCode, 503, "no account yet");
  assert.equal((await call(boss, "PUT", "/platform/defaults/prices", { prices: null, code: await code(boss) })).statusCode, 200);
  assert.match(errorOf(await save("telephony", twilio("AC1"))), /price of a phone call/);
  const prices = { markup: 0.5, sttPerMinute: null, ttsPer1kChars: null, callPerMinute: 0.02, webCallPerMinute: 0, bridgePerMinute: null, emailPerSend: null, smsPerSend: 0.003, whatsappTemplatePerSend: null };
  assert.equal((await call(boss, "PUT", "/platform/defaults/prices", { prices, code: await code(boss) })).statusCode, 200);

  // Saved only: new numbers still go to .env's account first.
  envPhones.push({ name: "telnyx", configureNumber: async () => ({ providerNumberId: "PNenv" }) } as unknown as TelephonyProvider);
  assert.equal((await save("telephony", { ...twilio("AC1"), asDefault: false })).statusCode, 200);
  assert.equal((await add(first)).json<{ provider: string }>().provider, "telnyx");
  envPhones.pop();
  await prisma.phoneNumber.deleteMany({ where: { number: first } });

  const ok = await save("telephony", twilio("AC1"));
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal((await add(first)).json<{ provider: string }>().provider, "twilio");
  assert.match(errorOf(await save("telephony", twilio("AC2"))), /1 phone number uses/);
  assert.equal((await save("telephony", twilio("AC1", "rotated"))).statusCode, 200, "a new token of the same account");
  assert.equal((await drop("telephony")).statusCode, 409);

  const plivo = await save("telephony", { providerId: "plivo", credentials: { authId: "MA1", authToken: "t" }, configuration: {} });
  assert.equal(plivo.statusCode, 200, plivo.body);
  const seen = plivo.json<PlatformDefaults>();
  assert.equal(seen.providers.find((p) => p.type === "telephony")!.providerId, "plivo");
  const old = seen.others.find((p) => p.providerId === "twilio")!;
  assert.deepEqual([old.inUse, old.webhookUrls?.webhook ?? null], [1, null]);
  assert.equal((await add(second)).json<{ provider: string }>().provider, "plivo");
  assert.equal((await prisma.phoneNumber.findUniqueOrThrow({ where: { number: first } })).provider, "twilio");
  assert.equal((await call(tenant, "POST", `/workspaces/${ws}/phone-numbers/${(await prisma.phoneNumber.findUniqueOrThrow({ where: { number: first } })).id}/reconnect`)).statusCode, 200, "its account still serves it");
  assert.equal((await drop("telephony", old.id!)).statusCode, 409);
  await prisma.phoneNumber.deleteMany({ where: { number: first } });
  assert.equal((await drop("telephony", old.id!)).statusCode, 200);

  assert.match((await save("telephony", { providerId: "exotel", credentials: { apiKey: "k", apiToken: "t" }, configuration: { accountSid: "ex1" } })).body, /configuration\.numbers/);
  assert.equal((await save("telephony", { providerId: "omnidimension", credentials: { apiKey: "k" }, configuration: { agentId: "1" } })).statusCode, 400);
  // Exotel does not check who owns a number, so only the listed ones can be claimed.
  assert.equal((await save("telephony", { providerId: "exotel", credentials: { apiKey: "k", apiToken: "t" }, configuration: { accountSid: "ex1", numbers: "+918012345678" } })).statusCode, 200);
  assert.equal((await add("+918012345678")).json<{ provider: string }>().provider, "exotel");
  assert.notEqual((await add("+918012345670")).json<{ provider?: string }>().provider, "exotel");
});

test("email: tried for real, then sends the app's email; owners hear of it through the account used before", async () => {
  envMail.length = 0;
  const saved = await save("email", { providerId: "resend", credentials: { apiKey: "re_new" }, configuration: { from: "new@example.test", costPerUnit: 0.002 } });
  assert.equal(saved.statusCode, 200, saved.body);
  const sent = asked.filter((a) => a.url === "https://api.resend.com/emails");
  assert.ok(sent.some((a) => a.auth === "Bearer re_new" && a.body.includes(boss.email)), "a test email to the owner");
  await until(() => envMail.some((m) => m.to === other.email), "the other owner's alert through the old account");
  const before = asked.length;
  assert.equal((await call(boss, "PUT", "/platform/defaults/controls", { signupsOpen: true, aiPaused: false, code: await code(boss) })).statusCode, 200);
  await until(() => asked.slice(before).some((a) => a.url === "https://api.resend.com/emails" && a.body.includes(other.email)), "the next alert through the new account");
});

test("storage: new files go to the bucket and are charged per day; a bucket with files stays readable; deleting a customer empties it", async () => {
  const r2 = (name: string) => ({ providerId: "r2", credentials: { accessKeyId: "a", secretAccessKey: "s" }, configuration: { accountId: "acc", bucket: name, costPerUnit: 30 } });
  assert.match((await save("storage", { ...r2("one"), configuration: { accountId: "acc", bucket: "one" } })).body, /costPerUnit/);
  const one = await save("storage", r2("one"));
  assert.equal(one.statusCode, 200, one.body);
  assert.equal(bucket.size, 0, "the test file was removed");

  const source = (await call(tenant, "POST", `/workspaces/${ws}/knowledge/sources`, { name: "Docs" })).json<{ id: string }>().id;
  const upload = async (name: string, who = tenant) => {
    const res = await app.inject({ method: "POST", url: `/workspaces/${ws}/knowledge/sources/${source}/documents?name=${name}`, headers: { ...who.headers, "content-type": "application/octet-stream" }, payload: Buffer.from("Opening hours are nine to five.") });
    assert.equal(res.statusCode, 201, res.body);
    const { id } = res.json<{ id: string }>();
    await until(async () => (await prisma.knowledgeDocument.findUniqueOrThrow({ where: { id } })).status === "READY", "the document");
    return prisma.knowledgeDocument.findUniqueOrThrow({ where: { id } });
  };
  const a = await upload("a.txt");
  assert.deepEqual([a.content, bucket.size], [null, 1]);

  const two = (await save("storage", r2("two"))).json<PlatformDefaults>();
  const kept = two.others.find((o) => o.type === "storage")!;
  assert.deepEqual([kept.configuration.bucket, kept.inUse, two.providers.find((p) => p.type === "storage")!.configuration.bucket], ["one", 1, "two"]);
  assert.equal((await drop("storage", kept.id!)).statusCode, 409);
  const b = await upload("b.txt");
  assert.notEqual(a.storageConnectionId, b.storageConnectionId);
  assert.equal((await call(tenant, "POST", `/workspaces/${ws}/knowledge/documents/${a.id}/reprocess`)).statusCode, 200);
  await until(async () => (await prisma.knowledgeDocument.findUniqueOrThrow({ where: { id: a.id } })).status === "READY", "the old bucket to be read");

  const prices = { markup: 1, prices: { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: null, emailPerSend: null, smsPerSend: null } };
  await meter(null, new Date(Date.now() - 60_000), prices);
  await meter(null, new Date(Date.now() - 60_000), prices);
  const charged = await prisma.usageEvent.findMany({ where: { organizationId: org, sourceType: "storage" } });
  assert.equal(charged.length, 1, "once a day");
  assert.ok(Math.abs(charged[0]!.amountUsd! - ((a.sizeBytes + b.sizeBytes) / 1e9) * 2) < 1e-12, `$30 a month is $1 a day, doubled: ${charged[0]!.amountUsd}`);

  // Back to the database: nothing new goes there, the files already there stay.
  assert.equal((await drop("storage")).statusCode, 200);
  assert.ok((await upload("c.txt")).content);
  assert.equal(bucket.size, 2);
});

test("several saved providers: one is only kept until it is made the default, without its key; the one before stays saved", async () => {
  const groq = { providerId: "groq", configuration: { defaultModel: "llama", models: [{ id: "llama", inputPricePerM: 1, outputPricePerM: 1 }] } };
  const llm = (d: PlatformDefaults) => [d.providers.find((p) => p.type === "llm")!.providerId, ...d.others.filter((p) => p.type === "llm").map((p) => p.providerId)];
  assert.equal((await save("llm", openai())).statusCode, 200);
  const added = await save("llm", { ...groq, credentials: { apiKey: "gsk-second" }, asDefault: false });
  assert.equal(added.statusCode, 200, added.body);
  assert.deepEqual(llm(added.json()), ["openai", "groq"]);
  assert.match(await chat(), /from gpt-x/);

  const wrong = await call(boss, "PUT", "/platform/defaults/providers/llm", { ...groq, asDefault: true, code: "000000" });
  assert.equal(wrong.statusCode, 401);
  assert.match(await chat(), /from gpt-x/);
  const switched = await save("llm", { ...groq, asDefault: true });
  assert.deepEqual(llm(switched.json()), ["groq", "openai"]);
  assert.match(await chat(), /from llama/);
  assert.equal(built.at(-1)!.apiKey, "gsk-second");
  const back = await save("llm", { providerId: "openai", configuration: openai().configuration, asDefault: true });
  assert.deepEqual(llm(back.json()), ["openai", "groq"]);
  assert.equal(await prisma.platformProvider.count({ where: { type: "llm", isDefault: true } }), 1);

  // A knowledge search model that is only saved converts nothing.
  const later = await save("embedding", { providerId: "openai", credentials: { apiKey: "sk-embed" }, configuration: { model: `later-${run}`, costPerUnit: 0.02 }, asDefault: false });
  const kept = later.json<PlatformDefaults>();
  assert.deepEqual([kept.providers.find((p) => p.type === "embedding")!.source, kept.others.find((p) => p.type === "embedding")!.preparing], ["env", null]);
});

test("knowledge search: a new model takes over only when every document is ready, and its use is charged", async () => {
  const model = `new-${run}`;
  const source = (await prisma.knowledgeSource.findFirstOrThrow({ where: { organizationId: org } })).id;
  const search = async () => (await call(tenant, "POST", `/workspaces/${ws}/knowledge/search`, { query: "hours", sourceIds: [source] })).body;
  assert.match(await search(), /nine to five/);
  const saved = await save("embedding", { providerId: "openai", credentials: { apiKey: "sk-embed" }, configuration: { model, costPerUnit: 0.02 } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.ok(saved.json<PlatformDefaults>().others.some((o) => o.type === "embedding" && o.preparing), "waits for the documents");
  await until(async () => (await prisma.platformProvider.count({ where: { type: "embedding", isDefault: true, preparing: false } })) === 1, "the switch");
  const missing = await prisma.knowledgeChunk.count({ where: { organizationId: org, embeddings: { none: { model } } } });
  assert.equal(missing, 0);
  await until(async () => (await call(boss, "GET", "/platform/defaults")).json<PlatformDefaults>().providers.find((p) => p.type === "embedding")!.model === model, "the new default");
  assert.match(await search(), /nine to five/);
  await until(async () => (await prisma.aiUsage.count({ where: { organizationId: org, providerType: "embedding" } })) > 0, "the usage");
  const used = await prisma.aiUsage.findFirstOrThrow({ where: { organizationId: org, providerType: "embedding" } });
  assert.deepEqual([used.inputTokens, used.credentialId], [1000, null]);
  assert.ok(Math.abs(used.costUsd! - 0.00002) < 1e-12);

  const gone = await prisma.organization.findUniqueOrThrow({ where: { id: org } });
  assert.equal((await call(boss, "DELETE", `/platform/organizations/${org}`, { confirmName: gone.name })).statusCode, 200);
  await until(() => bucket.size === 0, "the customer's files to leave the bucket");
});
