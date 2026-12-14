// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// Phase F1: SMS as a channel. Inbound texts on a Twilio number are answered by the employee from the same number;
// the provider's API is a fake.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, beforeEach, test } from "node:test";
import type { AIProvider, CompletionRequest } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT, memoryService } from "@workforce/memory";
import { defaultEmployeeConfig, type EmployeeChannelInfo, type EmployeeChannels, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { exotelProvider, twilioProvider, twilioSignature, type TelephonyProvider } from "@workforce/telephony";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://sms.example.test";
const TOKEN = "twilio-sms-token";
const SECRET = "test-credentials-secret-0123456789abcdef";
const SUFFIX = String(Date.now()).slice(-7);
const NUMBER = `+1555${SUFFIX}`; // the employee's SMS number
const VONAGE_NUMBER = `+1556${SUFFIX}`;
const CUSTOMER = "+15557654321";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
let numberId: string;

let reply = "OK.";
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req: CompletionRequest) {
    if (req.system.startsWith(EXTRACTION_PROMPT)) {
      yield { type: "text", text: '{"memories":[]}' };
    } else yield { type: "text", text: reply };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

// Twilio's API: sends and number configuration.
let texts: URLSearchParams[] = [];
let configured: URLSearchParams[] = [];
const twilio = twilioProvider(
  { accountSid: "ACsms", authToken: TOKEN },
  "https://twilio.test",
  (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = new URLSearchParams(String(init?.body));
    if (url.endsWith("/Messages.json")) {
      texts.push(body);
      return new Response(JSON.stringify({ sid: `SMout${texts.length}${Date.now()}` }), { status: 201 });
    }
    configured.push(body);
    return new Response("{}", { status: 200 });
  }) as typeof fetch,
);
// Vonage cannot send SMS.
const vonage = { ...twilio, name: "vonage", sendSms: undefined } as TelephonyProvider;

const exotel = exotelProvider({ apiKey: "k", apiToken: "exotel-token", accountSid: "acct" });
const call = (method: "GET" | "PUT", url: string, payload?: object, headers = adminOf(orgA)) => app.inject({ method, url, headers, payload });
const until = async (ok: () => boolean | Promise<boolean>, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(15);
  }
};

let count = 0;
/** A text from the customer, signed like Twilio signs it. */
const inbound = (o: { to?: string; path?: string; token?: string; body?: string; signature?: string } = {}) => {
  const params = { MessageSid: `SMin${++count}${Date.now()}`, From: CUSTOMER, To: o.to ?? NUMBER, Body: o.body ?? "Do you open on Sunday?", SmsStatus: "received" };
  const path = o.path ?? "/sms/twilio";
  return {
    sid: params.MessageSid,
    res: app.inject({
      method: "POST",
      url: path,
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": o.signature ?? twilioSignature(o.token ?? TOKEN, PUBLIC + path, params) },
      payload: new URLSearchParams(params).toString(),
    }),
  };
};
const rows = (sid?: string) => prisma.channelMessage.findMany({ where: { organizationId: orgA, channel: "sms", ...(sid && { providerMessageId: sid }) }, orderBy: { createdAt: "asc" } });
const settled = async (sid: string) => {
  await until(async () => {
    const row = (await rows(sid))[0];
    return !!row && row.status !== "RECEIVED" && (await prisma.channelMessage.count({ where: { organizationId: orgA, channel: "sms", direction: "OUTBOUND", status: "PENDING" } })) === 0;
  }, `text ${sid} to be answered`);
};

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    memory: () => memoryService(model, 5000),
    logger: false,
    publicUrl: PUBLIC,
    credentialsKey: SECRET,
    whatsapp: [],
    voice: { telephony: [twilio, vonage, exotel] },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  ava = (await app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(orgA), payload: { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Receptionist" } })).json<EmployeeDetail>().id;
  assert.equal((await app.inject({ method: "POST", url: `/workspaces/${ws}/employees/${ava}/publish`, headers: adminOf(orgA), payload: { version: 1 } })).statusCode, 200);
  const number = (n: string, provider: string) =>
    prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: n, provider, providerNumberId: "PN1", greeting: "Hi", createdBy: "user_admin" } });
  numberId = (await number(NUMBER, "twilio")).id;
  await number(VONAGE_NUMBER, "vonage");
});
beforeEach(() => {
  reply = "OK.";
  texts = [];
  configured = [];
});
after(async () => {
  await app.close();
  await prisma.optOut.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await deleteOrgs(orgA, orgB);
});

const saveSms = (phoneNumberId: string, extra: object = {}) => call("PUT", `/workspaces/${ws}/employees/${ava}/channels/sms`, { config: { phoneNumberId, ...extra } });

test("saving the channel on a Vonage number is refused", async () => {
  const vonageId = (await prisma.phoneNumber.findFirstOrThrow({ where: { number: VONAGE_NUMBER } })).id;
  const res = await saveSms(vonageId);
  assert.equal(res.statusCode, 400);
  assert.match(res.payload, /This phone provider cannot send SMS/);
  assert.equal((await saveSms("missing")).statusCode, 400);
});

test("inbound SMS is answered by the employee on the same number", async () => {
  const saved = await saveSms(numberId);
  assert.equal(saved.statusCode, 200, saved.payload);
  const info = saved.json<EmployeeChannelInfo>();
  assert.equal(info.address, NUMBER);
  assert.equal(info.warning, undefined);
  assert.equal(info.url, `${PUBLIC}/sms/twilio`);
  assert.equal(configured.at(-1)?.get("SmsUrl"), `${PUBLIC}/sms/twilio`, "the number is pointed at us");
  const listed = (await call("GET", `/workspaces/${ws}/employees/${ava}/channels`)).json<EmployeeChannels>().channels.find((c) => c.kind === "sms");
  assert.equal(listed?.url, `${PUBLIC}/sms/twilio`);
  assert.equal(listed?.secret, null, "the SMS channel's secret and email hook are never returned");

  reply = "Yes, from 10 to 4.";
  const { sid, res } = inbound();
  const answer = await res;
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.payload, "<Response/>");
  await settled(sid);
  assert.equal(texts.length, 1);
  assert.equal(texts[0]?.get("From"), NUMBER);
  assert.equal(texts[0]?.get("To"), CUSTOMER);
  assert.equal(texts[0]?.get("Body"), "Yes, from 10 to 4.");
  const [inboundRow, outboundRow] = await rows();
  assert.equal(inboundRow?.direction, "INBOUND");
  assert.equal(inboundRow?.status, "ANSWERED");
  assert.equal(outboundRow?.direction, "OUTBOUND");
  assert.equal(outboundRow?.status, "SENT");
  assert.equal(outboundRow?.from, NUMBER, "metering joins sent texts to the number by `from`");
  assert.equal(await prisma.conversation.count({ where: { organizationId: orgA, employeeId: ava, channel: "sms" } }), 1);
  assert.equal((await rows()).length, 2);

  // The provider retries a webhook: nothing is answered twice.
  const retried = await app.inject({ method: "POST", url: "/sms/twilio", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, `${PUBLIC}/sms/twilio`, { MessageSid: sid, From: CUSTOMER, To: NUMBER, Body: "Do you open on Sunday?", SmsStatus: "received" }) }, payload: new URLSearchParams({ MessageSid: sid, From: CUSTOMER, To: NUMBER, Body: "Do you open on Sunday?", SmsStatus: "received" }).toString() });
  assert.equal(retried.statusCode, 200);
  await sleep(100);
  assert.equal((await rows()).length, 2);
});

test("long replies are split at 1600 characters", async () => {
  reply = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" "); // about 2,900 characters
  const { sid, res } = inbound();
  assert.equal((await res).statusCode, 200);
  await settled(sid);
  assert.ok(texts.length >= 2);
  assert.ok(texts.every((t) => (t.get("Body") ?? "").length <= 1600));
  assert.equal(texts.map((t) => t.get("Body")).join(" "), reply);
});

test("an SMS to a number without an SMS channel is acknowledged and ignored", async () => {
  const before = (await rows()).length;
  const { sid, res } = inbound({ to: "+15550000000" });
  assert.equal((await res).statusCode, 200);
  await sleep(150);
  assert.equal((await rows(sid)).length, 0);
  assert.equal((await rows()).length, before);
  assert.equal(texts.length, 0);
});

test("a status callback is acknowledged and not answered", async () => {
  const params = { MessageSid: "SMstatus1", MessageStatus: "delivered", From: NUMBER, To: CUSTOMER };
  const res = await app.inject({ method: "POST", url: "/sms/twilio", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, `${PUBLIC}/sms/twilio`, params) }, payload: new URLSearchParams(params).toString() });
  assert.equal(res.statusCode, 200);
  await sleep(100);
  assert.equal((await rows("SMstatus1")).length, 0);
});

test("a bad signature is refused", async () => {
  const { sid, res } = inbound({ signature: "AAAA" });
  assert.equal((await res).statusCode, 403);
  assert.equal((await inbound({ token: "someone-elses-token" }).res).statusCode, 403);
  await sleep(100);
  assert.equal((await rows(sid)).length, 0);
});

test("another organization's connection cannot reach the number", async () => {
  await call("GET", "/workspaces", undefined, adminOf(orgB)); // creates the organization's workspace
  const theirs = (
    await app.inject({
      method: "POST",
      url: "/providers/connections",
      headers: adminOf(orgB),
      payload: { providerType: "telephony", providerId: "twilio", displayName: "Their Twilio", credentials: { accountSid: "ACother", authToken: "other-token-7777" }, configuration: {} },
    })
  ).json<{ id: string }>();
  assert.ok(theirs.id);
  const { sid, res } = inbound({ path: `/sms/twilio/c/${theirs.id}`, token: "other-token-7777" });
  assert.equal((await res).statusCode, 200, "validly signed by its own account");
  await sleep(150);
  assert.equal((await rows(sid)).length, 0);
  assert.equal(texts.length, 0);
  assert.equal((await inbound({ path: "/sms/twilio/c/unknown-connection" }).res).statusCode, 404);
});

test("an Exotel number's webhook URL carries the token Exotel's verification asks for; a removed number gives no URL", async () => {
  const EXOTEL_NUMBER = `+1557${SUFFIX}`;
  const row = await prisma.phoneNumber.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: EXOTEL_NUMBER, provider: "exotel", providerNumberId: EXOTEL_NUMBER, greeting: "Hi", createdBy: "user_admin" },
  });
  const saved = (await saveSms(row.id)).json<EmployeeChannelInfo>();
  assert.equal(saved.warning, undefined);
  assert.equal(saved.secret, null);
  assert.ok(saved.url?.startsWith(`${PUBLIC}/sms/exotel?token=`), saved.url ?? "");
  assert.equal(exotel.verifyWebhook({ url: saved.url!, params: {}, rawBody: "", headers: {} }), true);
  const params = { SmsSid: `EXin${Date.now()}`, From: "09811000001", To: EXOTEL_NUMBER, Body: "Hello" };
  const path = saved.url!.slice(PUBLIC.length);
  const res = await app.inject({ method: "POST", url: path, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(params).toString() });
  assert.equal(res.statusCode, 200, "not 403");
  await until(async () => (await prisma.channelMessage.count({ where: { organizationId: orgA, providerMessageId: params.SmsSid } })) > 0, "the Exotel text to be recorded");

  await prisma.phoneNumber.delete({ where: { id: row.id } });
  const listed = (await call("GET", `/workspaces/${ws}/employees/${ava}/channels`)).json<EmployeeChannels>().channels.find((c) => c.kind === "sms");
  assert.equal(listed?.url, null);
  assert.equal(listed?.secret, null);
});

// Opt-outs: STOP reaches every SMS number of the organization (Task 5).
const FAN = "+15551230099";
const FAN_INBOUND = (o: { to?: string; body: string }) => {
  const params = { MessageSid: `SMopt${++count}${Date.now()}`, From: FAN, To: o.to ?? NUMBER, Body: o.body, SmsStatus: "received" };
  return { sid: params.MessageSid, res: app.inject({ method: "POST", url: "/sms/twilio", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, `${PUBLIC}/sms/twilio`, params) }, payload: new URLSearchParams(params).toString() }) };
};
const optRow = (channel = "sms") => prisma.optOut.findUnique({ where: { organizationId_phone_channel: { organizationId: orgA, phone: FAN, channel } } });
const NUMBER_B = `+1557${SUFFIX}`;

test("SMS STOP opts the number out of every SMS in the organization", async () => {
  assert.equal((await saveSms(numberId)).statusCode, 200);
  const numberB = await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: NUMBER_B, provider: "twilio", providerNumberId: "PN2", greeting: "Hi", createdBy: "user_admin" } });
  // A second employee answers on number B.
  const bea = (await app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(orgA), payload: { ...defaultEmployeeConfig("UTC"), name: "Bea", role: "Receptionist" } })).json<EmployeeDetail>().id;
  assert.equal((await app.inject({ method: "POST", url: `/workspaces/${ws}/employees/${bea}/publish`, headers: adminOf(orgA), payload: { version: 1 } })).statusCode, 200);
  await prisma.phoneNumber.update({ where: { id: numberB.id }, data: { employeeId: bea } });
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${bea}/channels/sms`, { config: { phoneNumberId: numberB.id } })).statusCode, 200);

  reply = "SHOULD NOT BE SENT";
  const stop = FAN_INBOUND({ body: " Stop. " });
  assert.equal((await stop.res).statusCode, 200);
  await settled(stop.sid);
  assert.deepEqual(texts.map((t) => t.get("Body")), ["You're unsubscribed and won't get more messages from us. Reply START to subscribe again."]);
  assert.equal(texts[0]?.get("To"), FAN);
  assert.ok(await optRow());
  assert.equal((await rows(stop.sid))[0]?.status, "ANSWERED");

  // Number B, same organization: logged and not answered.
  texts = [];
  const other = FAN_INBOUND({ to: NUMBER_B, body: "Are you open?" });
  assert.equal((await other.res).statusCode, 200);
  await settled(other.sid);
  assert.equal(texts.length, 0);
  const row = (await rows(other.sid))[0];
  assert.equal(row?.status, "REJECTED");
  assert.equal(row?.error, "opted out");

  // The send_sms tool refuses the phone.
  const sendSms = await import("./sms.ts").then((m) => m.smsSender(async () => twilio));
  await assert.rejects(sendSms({ organizationId: orgA, workspaceId: ws } as never, { phoneNumberId: numberId, to: FAN, text: "Hello" } as never), /opted out/);
  assert.equal(texts.length, 0);

  // START opts back in.
  const start = FAN_INBOUND({ body: "start" });
  assert.equal((await start.res).statusCode, 200);
  await settled(start.sid);
  assert.equal(await optRow(), null);
  assert.deepEqual(texts.map((t) => t.get("Body")), ["You're subscribed again."]);
  texts = [];
  reply = "Yes, we are open.";
  const again = FAN_INBOUND({ to: NUMBER_B, body: "Are you open?" });
  await again.res;
  await settled(again.sid);
  assert.deepEqual(texts.map((t) => t.get("Body")), ["Yes, we are open."]);
});

test("STOP on a turned-off SMS channel is still recorded, and nothing is sent", async () => {
  await prisma.optOut.deleteMany({ where: { organizationId: orgA } });
  await prisma.employeeChannel.updateMany({ where: { organizationId: orgA, address: NUMBER }, data: { enabled: false } });
  try {
    const stop = FAN_INBOUND({ body: "STOP" });
    assert.equal((await stop.res).statusCode, 200);
    await settled(stop.sid);
    assert.ok(await optRow());
    assert.equal(texts.length, 0);
    assert.equal((await rows(stop.sid))[0]?.status, "REJECTED");
  } finally {
    await prisma.employeeChannel.updateMany({ where: { organizationId: orgA, address: NUMBER }, data: { enabled: true } });
    await prisma.optOut.deleteMany({ where: { organizationId: orgA } });
  }
});
