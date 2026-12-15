// HubSpot and Salesforce adapters against fake APIs, and the record built from captured fields. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hubspotCrm, instantlyCrm, salesforceCrm, salesforceHost, zohoBiginCrm } from "@workforce/providers";
import { crmRecordOf } from "@workforce/shared";

type Call = { method: string; url: string; body: unknown; auth: string | null };

function fakeApi(answer: (c: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const raw = init.body === undefined ? undefined : String(init.body);
    const c: Call = {
      method: init.method ?? "GET",
      url: String(url),
      body: raw === undefined ? undefined : raw.startsWith("{") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)),
      auth: new Headers(init.headers).get("authorization"),
    };
    calls.push(c);
    const { status = 200, body } = answer(c);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

test("crmRecordOf: the customer id fills email or phone, identity is split from details", () => {
  assert.deepEqual(crmRecordOf("Mia@Example.com", { name: "Mia Wong", stage: "qualified" }, "workflow"), {
    email: "mia@example.com",
    name: "Mia Wong",
    details: { stage: "qualified" },
    source: "workflow",
  });
  assert.deepEqual(crmRecordOf("+919800000001", { company: "Lata Interiors", email: "lata@x.in" }, "voice"), {
    email: "lata@x.in",
    phone: "+919800000001",
    company: "Lata Interiors",
    details: {},
    source: "voice",
  });
  assert.deepEqual(crmRecordOf("", { need: "chairs" }, "web_chat"), { details: { need: "chairs" }, source: "web_chat" });
});

test("HubSpot: creates a new contact with a note; updates an existing one; errors carry HubSpot's message", async () => {
  let existing: string | null = null;
  const api = fakeApi((c) => {
    if (c.url.endsWith("/contacts/search")) return { body: { total: existing ? 1 : 0, results: existing ? [{ id: existing }] : [] } };
    if (c.method === "POST" && c.url.endsWith("/objects/contacts")) return { status: 201, body: { id: "101" } };
    if (c.method === "PATCH") return { body: { id: existing } };
    if (c.url.endsWith("/objects/notes")) return { status: 201, body: { id: "n1" } };
    return { status: 404 };
  });
  const crm = hubspotCrm({ accessToken: "pat-1", fetch: api.fetch });
  const record = crmRecordOf("+919800000001", { name: "Lata Rao", need: "50 <chairs>" }, "voice");
  assert.deepEqual(await crm.upsertContact(record), { id: "101", created: true });
  assert.equal(api.calls[0]?.auth, "Bearer pat-1");
  assert.deepEqual((api.calls[0]?.body as { filterGroups: unknown[] }).filterGroups.length, 2); // phone and mobile phone
  assert.deepEqual((api.calls[1]?.body as { properties: unknown }).properties, { phone: "+919800000001", firstname: "Lata", lastname: "Rao" });
  const note = api.calls[2]?.body as { properties: { hs_note_body: string }; associations: { to: { id: string }; types: { associationTypeId: number }[] }[] };
  assert.match(note.properties.hs_note_body, /need: 50 &lt;chairs&gt;/);
  assert.deepEqual([note.associations[0]?.to.id, note.associations[0]?.types[0]?.associationTypeId], ["101", 202]);

  existing = "77";
  api.calls.length = 0;
  assert.deepEqual(await crm.upsertContact(crmRecordOf("a@b.co", {}, "workflow")), { id: "77", created: false });
  assert.deepEqual(api.calls.map((c) => c.method), ["POST", "PATCH"]); // no note: nothing besides identity

  const refusing = hubspotCrm({ accessToken: "bad", fetch: fakeApi(() => ({ status: 401, body: { status: "error", message: "Authentication credentials not found." } })).fetch });
  await assert.rejects(refusing.check(), (err: Error & { kind?: string }) => err.kind === "auth" && /401: Authentication credentials not found/.test(err.message));
});

test("Salesforce: logs in with client credentials, finds a Contact, else creates a Lead, files a Task, logs in again on 401", async () => {
  let contact: string | null = null;
  let expireOnce = false;
  let logins = 0;
  const api = fakeApi((c) => {
    if (c.url.endsWith("/services/oauth2/token")) {
      logins++;
      return { body: { access_token: `tok${logins}`, instance_url: "https://acme.my.salesforce.com" } };
    }
    if (expireOnce) {
      expireOnce = false;
      return { status: 401, body: [{ message: "Session expired or invalid", errorCode: "INVALID_SESSION_ID" }] };
    }
    if (c.url.includes("/query?q=")) {
      const q = decodeURIComponent(c.url.split("q=")[1]!);
      return { body: { records: q.includes("FROM Contact") && contact ? [{ Id: contact }] : [] } };
    }
    if (c.method === "POST" && c.url.endsWith("/sobjects/Lead")) return { status: 201, body: { id: "00Q1", success: true, errors: [] } };
    if (c.method === "POST" && c.url.endsWith("/sobjects/Task")) return { status: 201, body: { id: "00T1", success: true } };
    if (c.method === "PATCH") return { status: 204 };
    return { status: 404, body: [{ message: "nope", errorCode: "NOT_FOUND" }] };
  });
  const crm = salesforceCrm({ domain: "https://acme.my.salesforce.com/", clientId: "id", clientSecret: "secret", fetch: api.fetch });

  assert.deepEqual(await crm.upsertContact(crmRecordOf("o'neil@x.com", { name: "Pat", budget: "5k" }, "whatsapp")), { id: "00Q1", created: true });
  assert.deepEqual(api.calls[0]?.body, { grant_type: "client_credentials", client_id: "id", client_secret: "secret" });
  assert.match(decodeURIComponent(api.calls[1]!.url), /Email = 'o\\'neil@x\.com'/);
  const lead = api.calls.find((c) => c.url.endsWith("/sobjects/Lead"))?.body;
  assert.deepEqual(lead, { Email: "o'neil@x.com", LastName: "Pat", Company: "Unknown" });
  const task = api.calls.find((c) => c.url.endsWith("/sobjects/Task"))?.body as Record<string, string>;
  assert.deepEqual([task.WhoId, task.Status], ["00Q1", "Completed"]);
  assert.match(task.Description!, /budget: 5k/);

  contact = "0031";
  expireOnce = true;
  api.calls.length = 0;
  assert.deepEqual(await crm.upsertContact(crmRecordOf("+14155550100", { company: "Acme" }, "voice")), { id: "0031", created: false });
  assert.equal(logins, 2);
  // Contacts have no Company field; an update sends only what a Contact has.
  assert.deepEqual(api.calls.find((c) => c.method === "PATCH")?.body, { Phone: "+14155550100" });

  assert.throws(() => salesforceHost("login.salesforce.com"), /My Domain/);
  assert.throws(() => salesforceHost("evil.example.com"), /My Domain/);
  assert.equal(salesforceHost("acme--dev.sandbox.my.salesforce.com"), "acme--dev.sandbox.my.salesforce.com");
});

test("Zoho Bigin: one cached token, finds by email else phone, creates when new, notes, data centre hosts", async () => {
  let existing: string | null = "c1";
  let tokens = 0;
  const api = fakeApi((c) => {
    if (c.url.includes("/oauth/v2/token")) {
      tokens++;
      return { body: { access_token: "zt", expires_in: 3600 } };
    }
    if (c.url.includes("/Contacts/search")) return existing ? { body: { data: [{ id: existing }] } } : { status: 204 };
    if (c.method === "POST" && c.url.endsWith("/Contacts")) return { status: 201, body: { data: [{ code: "SUCCESS", details: { id: "c2" } }] } };
    if (c.url.endsWith("/Notes")) return { status: 201, body: { data: [{ code: "SUCCESS" }] } };
    if (c.url.includes("/users")) return { body: { users: [{ id: "u1" }] } };
    return { status: 404 };
  });
  const crm = zohoBiginCrm({ clientId: "id", clientSecret: "sec", refreshToken: "rt", dataCenter: "in", fetch: api.fetch });
  assert.deepEqual(await crm.upsertContact(crmRecordOf("a@b.co", { need: "chairs" }, "voice")), { id: "c1", created: false });
  assert.match(api.calls[0]!.url, /^https:\/\/accounts\.zoho\.in\/oauth\/v2\/token/);
  assert.match(api.calls[1]!.url, /^https:\/\/www\.zohoapis\.in\/bigin\/v2\/Contacts\/search\?email=a%40b\.co/);
  assert.equal(api.calls[1]?.auth, "Zoho-oauthtoken zt");
  assert.match(api.calls[2]!.url, /\/Contacts\/c1\/Notes$/);
  assert.match(JSON.stringify(api.calls[2]!.body), /need: chairs/);

  existing = null;
  api.calls.length = 0;
  assert.deepEqual(await crm.upsertContact(crmRecordOf("+14155550100", { name: "Pat Lee" }, "voice")), { id: "c2", created: true });
  assert.match(api.calls[0]!.url, /search\?phone=/);
  assert.deepEqual((api.calls[1]!.body as { data: unknown[] }).data[0], { First_Name: "Pat", Last_Name: "Lee", Mobile: "+14155550100" });
  assert.equal(api.calls.length, 2); // no note: nothing besides identity
  assert.equal(tokens, 1);
  await crm.check();
});

test("Zoho Bigin: the token is shared between separately built clients and concurrent calls, per refresh token", async () => {
  let tokens = 0;
  const api = fakeApi((c) => {
    if (c.url.includes("/oauth/v2/token")) {
      tokens++;
      return { body: { access_token: "zt", expires_in: 3600 } };
    }
    return { body: { users: [] } };
  });
  const make = (refreshToken: string) => zohoBiginCrm({ clientId: "id-shared", clientSecret: "sec", refreshToken, dataCenter: "eu", fetch: api.fetch });
  await Promise.all([make("rt-shared").check(), make("rt-shared").check()]);
  await make("rt-shared").check();
  assert.equal(tokens, 1);
  await make("rt-other").check();
  assert.equal(tokens, 2);
  // 200 more connections push the oldest out of the cache: rt-shared fetches again.
  for (let i = 0; i < 200; i++) await make(`rt-churn-${i}`).check();
  const before = tokens;
  await make("rt-shared").check();
  assert.equal(tokens, before + 1);
});

test("Instantly: adds the lead to the campaign; needs an email", async () => {
  const api = fakeApi((c) => (c.method === "POST" ? { body: { id: "l1" } } : { body: { id: "camp" } }));
  const crm = instantlyCrm({ apiKey: "k", campaignId: "camp", fetch: api.fetch });
  assert.deepEqual(await crm.upsertContact(crmRecordOf("a@b.co", { name: "Pat Lee", company: "Acme", phone: "+1", need: "x" }, "voice")), { id: "l1", created: true });
  assert.equal(api.calls[0]?.url, "https://api.instantly.ai/api/v2/leads");
  assert.equal(api.calls[0]?.auth, "Bearer k");
  assert.deepEqual(api.calls[0]?.body, { campaign: "camp", skip_if_in_campaign: true, email: "a@b.co", first_name: "Pat", last_name: "Lee", phone: "+1", company_name: "Acme", custom_variables: { need: "x" } });
  await assert.rejects(crm.upsertContact(crmRecordOf("+14155550100", {}, "voice")), (e: Error & { kind?: string }) => e.kind === "invalid" && /needs the lead's email/.test(e.message));
  await crm.check();
  assert.equal(api.calls.at(-1)?.url, "https://api.instantly.ai/api/v2/campaigns/camp");
});
