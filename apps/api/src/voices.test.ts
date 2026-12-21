// Voice cloning: the routes against a fake ElevenLabs (needs the database: pnpm infra:up).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { VoiceCloneInfo, Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const SECRET = "test-credentials-secret-0123456789abcdef";
const orgFree = newOrg();
const orgGrowth = newOrg();
const orgOwn = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;

type Call = { method: string; path: string; key: string | null; fields: Record<string, string>; files: string[] };
let calls: Call[] = [];
let n = 0;
const vendor: typeof fetch = async (url, init) => {
  const u = new URL(String(url));
  const call: Call = { method: init?.method ?? "GET", path: u.pathname, key: new Headers(init?.headers).get("xi-api-key"), fields: {}, files: [] };
  if (init?.body instanceof FormData)
    for (const [k, v] of init.body.entries()) {
      if (v instanceof Blob) call.files.push(`${k}:${(v as File).name}:${v.type}`);
      else call.fields[k] = v;
    }
  calls.push(call);
  if (u.pathname === "/v1/voices/add") return Response.json({ voice_id: `voice_${++n}` });
  if (u.pathname.startsWith("/v1/text-to-speech/")) return new Response(Buffer.alloc(160, 0xff));
  return new Response(null, { status: u.pathname.endsWith("gone") ? 404 : 200 });
};

const ws = async (org: string) => (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]!.id;
/** A multipart body by hand: fields, then audio files. */
const form = (fields: Record<string, string>, files: { name: string; type: string; data: Buffer }[] = [{ name: "a.wav", type: "audio/wav", data: Buffer.from("RIFFdata") }]) => {
  const b = "XBOUNDARYX";
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const f of files) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from("\r\n"));
  parts.push(Buffer.from(`--${b}--\r\n`));
  return { headers: { "content-type": `multipart/form-data; boundary=${b}` }, payload: Buffer.concat(parts) };
};
const clone = (org: string, w: string, fields: Record<string, string> = { name: "Asha", consent: "yes" }, files?: Parameters<typeof form>[1], who = adminOf) => {
  const { headers, payload } = form(fields, files);
  return app.inject({ method: "POST", url: `/workspaces/${w}/voices`, headers: { ...who(org), ...headers }, payload });
};
const plan = (organizationId: string, p: string) =>
  prisma.billingAccount.upsert({ where: { organizationId }, create: { organizationId, plan: p, status: "active" }, update: { plan: p, status: "active" } });

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    credentialsKey: SECRET,
    elevenLabsKey: "platform-key",
    providerFetch: { vendor },
    billing: { enforced: true, meter: { markup: 0.5, prices: { sttPerMinute: 0, ttsPer1kChars: 0, callPerMinute: 0, emailPerSend: 0, smsPerSend: 0 } } },
    logger: false,
  });
});
after(async () => {
  await deleteOrgs(orgFree, orgGrowth, orgOwn);
  await app.close();
});

test("voices: members refused, consent and files required, Pay as you go refused", async () => {
  const w = await ws(orgFree);
  assert.equal((await clone(orgFree, w, undefined, undefined, memberOf)).statusCode, 403);
  assert.equal((await clone(orgFree, w, { name: "Asha" })).statusCode, 400, "no consent");
  assert.equal((await clone(orgFree, w, { name: "Asha", consent: "no" })).statusCode, 400);
  assert.equal((await clone(orgFree, w, undefined, [])).statusCode, 400, "no files");
  assert.equal((await clone(orgFree, w, undefined, [{ name: "a.txt", type: "text/plain", data: Buffer.from("x") }])).statusCode, 400, "not audio");
  const res = await clone(orgFree, w);
  assert.equal(res.statusCode, 402, res.payload);
  assert.match(res.payload, /voice clones/);
  assert.equal(calls.filter((c) => c.path === "/v1/voices/add").length, 0);
});

test("voices: clone on the platform key stores consent; own connection is not counted; delete clears employees", async () => {
  const w = await ws(orgGrowth);
  await plan(orgGrowth, "growth");
  calls = [];
  const res = await clone(orgGrowth, w, { name: "Asha", consent: "yes" }, [
    { name: "a.wav", type: "audio/wav", data: Buffer.from("RIFFone") },
    { name: "b.mp3", type: "audio/mpeg", data: Buffer.from("two") },
  ]);
  assert.equal(res.statusCode, 201, res.payload);
  const made = res.json<VoiceCloneInfo>();
  assert.equal(made.connectionId, null);
  assert.equal(calls[0]!.key, "platform-key");
  assert.equal(calls[0]!.fields.name, "Asha");
  assert.equal(calls[0]!.fields.remove_background_noise, "true");
  assert.deepEqual(calls[0]!.files, ["files:a.wav:audio/wav", "files:b.mp3:audio/mpeg"]);
  const row = await prisma.voiceClone.findUniqueOrThrow({ where: { id: made.id } });
  assert.equal(row.consentBy, "user_admin");
  assert.match(row.consentText, /permission to clone this voice/);

  // Fill the plan: 3 platform clones. A fourth is refused.
  await clone(orgGrowth, w);
  await clone(orgGrowth, w);
  assert.equal((await clone(orgGrowth, w)).statusCode, 402);
  assert.equal((await app.inject({ method: "GET", url: `/workspaces/${w}/voices`, headers: adminOf(orgGrowth) })).json<VoiceCloneInfo[]>().length, 3);

  // An ElevenLabs connection of its own: made on its key, not counted.
  const conn = await app.inject({ method: "POST", url: "/providers/connections", headers: adminOf(orgGrowth), payload: { providerType: "tts", providerId: "elevenlabs", displayName: "Mine", credentials: { apiKey: "own-key-12345678" }, configuration: {} } });
  assert.equal(conn.statusCode, 201, conn.payload);
  assert.equal((await app.inject({ method: "POST", url: `/providers/connections/${conn.json<{ id: string }>().id}/default`, headers: adminOf(orgGrowth) })).statusCode, 200);
  calls = [];
  const own = await clone(orgGrowth, w);
  assert.equal(own.statusCode, 201, own.payload);
  assert.equal(calls[0]!.key, "own-key-12345678");
  assert.equal(own.json<VoiceCloneInfo>().connectionId, conn.json<{ id: string }>().id);

  // Preview: a WAV.
  const preview = await app.inject({ method: "POST", url: `/workspaces/${w}/voices/${made.id}/preview`, headers: adminOf(orgGrowth) });
  assert.equal(preview.statusCode, 200, preview.payload);
  assert.equal(preview.headers["content-type"], "audio/wav");
  assert.equal(preview.rawPayload.toString("ascii", 0, 4), "RIFF");
  assert.equal(calls.at(-1)!.key, "platform-key");

  // Delete clears the voice on the workspace's employees using it, and keeps the rest of the override.
  const org = await prisma.workspace.findUniqueOrThrow({ where: { id: w } });
  const emp = async (voice: string) =>
    (
      await prisma.aiEmployee.create({
        data: { organizationId: org.organizationId, workspaceId: w, createdBy: "x", providerOverrides: { tts: { connectionId: null, voice } } },
      })
    ).id;
  const [using, other] = [await emp(made.providerVoiceId), await emp("someone-else")];
  // Workflows carry their own overrides, which win over the employee's: they are cleared too.
  const flow = await prisma.workflow.create({
    data: { organizationId: org.organizationId, workspaceId: w, name: "Flow", hookToken: `hook-${made.id}`, createdBy: "x", providerOverrides: { tts: { connectionId: null, voice: made.providerVoiceId } } },
  });
  calls = [];
  assert.equal((await app.inject({ method: "DELETE", url: `/workspaces/${w}/voices/${made.id}`, headers: adminOf(orgGrowth) })).statusCode, 204);
  assert.equal(calls[0]!.method, "DELETE");
  assert.equal(calls[0]!.path, `/v1/voices/${made.providerVoiceId}`);
  assert.equal(await prisma.voiceClone.count({ where: { id: made.id } }), 0);
  assert.deepEqual((await prisma.aiEmployee.findUniqueOrThrow({ where: { id: using } })).providerOverrides, { tts: { connectionId: null } });
  assert.deepEqual((await prisma.aiEmployee.findUniqueOrThrow({ where: { id: other } })).providerOverrides, { tts: { connectionId: null, voice: "someone-else" } });
  assert.deepEqual((await prisma.workflow.findUniqueOrThrow({ where: { id: flow.id } })).providerOverrides, { tts: { connectionId: null } });
});

test("voices: another workspace's clone is a 404", async () => {
  const wFree = await ws(orgFree);
  const wGrowth = await ws(orgGrowth);
  const id = (await prisma.voiceClone.findFirstOrThrow({ where: { workspaceId: wGrowth } })).id;
  for (const [method, suffix] of [["DELETE", ""], ["POST", "/preview"]] as const)
    assert.equal((await app.inject({ method, url: `/workspaces/${wFree}/voices/${id}${suffix}`, headers: adminOf(orgFree) })).statusCode, 404);
  assert.equal((await app.inject({ method: "DELETE", url: `/workspaces/${wGrowth}/voices/${id}`, headers: adminOf(orgFree) })).statusCode, 404, "another organization's workspace");
});

test("voices: 503 without a platform key or own connection", async () => {
  const bare = await buildApp({ authenticate: headerAuth, credentialsKey: SECRET, elevenLabsKey: null, providerFetch: { vendor }, logger: false });
  const w = (await bare.inject({ method: "GET", url: "/workspaces", headers: adminOf(orgOwn) })).json<Workspace[]>()[0]!.id;
  const { headers, payload } = form({ name: "Asha", consent: "yes" });
  assert.equal((await bare.inject({ method: "POST", url: `/workspaces/${w}/voices`, headers: { ...adminOf(orgOwn), ...headers }, payload })).statusCode, 503);
  await bare.close();
});

test("voices: upload limits and a deleted connection", async () => {
  const w = await ws(orgOwn);
  await plan(orgOwn, "scale");
  const wav = (bytes: number) => ({ name: "a.wav", type: "audio/wav", data: Buffer.alloc(bytes) });
  const MB = 1024 * 1024;
  calls = [];
  assert.equal((await clone(orgOwn, w, undefined, [wav(10 * MB + 10)])).statusCode, 413, "one file over 10 MB");
  assert.equal((await clone(orgOwn, w, undefined, [wav(6 * MB), wav(6 * MB)])).statusCode, 413, "two files over 10 MB together");
  assert.equal((await clone(orgOwn, w, undefined, Array.from({ length: 6 }, () => wav(10)))).statusCode, 400, "six files");
  assert.equal((await clone(orgOwn, w, undefined, [wav(10), { name: "a.txt", type: "text/plain", data: Buffer.from("x") }])).statusCode, 400, "not audio");
  assert.equal(calls.length, 0, "nothing reached ElevenLabs");

  // A clone whose connection is gone can still be deleted (row only; the preview stays refused).
  const conn = await app.inject({ method: "POST", url: "/providers/connections", headers: adminOf(orgOwn), payload: { providerType: "tts", providerId: "elevenlabs", displayName: "Gone", credentials: { apiKey: "own-key-87654321" }, configuration: {} } });
  await app.inject({ method: "POST", url: `/providers/connections/${conn.json<{ id: string }>().id}/default`, headers: adminOf(orgOwn) });
  const made = (await clone(orgOwn, w)).json<VoiceCloneInfo>();
  const orgId = (await prisma.workspace.findUniqueOrThrow({ where: { id: w } })).organizationId;
  const { id: using } = await prisma.aiEmployee.create({
    data: { organizationId: orgId, workspaceId: w, createdBy: "x", providerOverrides: { tts: { connectionId: null, voice: made.providerVoiceId }, stt: { connectionId: null } } },
  });
  await prisma.providerConnection.delete({ where: { id: conn.json<{ id: string }>().id } });
  assert.equal((await app.inject({ method: "POST", url: `/workspaces/${w}/voices/${made.id}/preview`, headers: adminOf(orgOwn) })).statusCode, 409);
  calls = [];
  assert.equal((await app.inject({ method: "DELETE", url: `/workspaces/${w}/voices/${made.id}`, headers: adminOf(orgOwn) })).statusCode, 204);
  assert.equal(calls.length, 0);
  assert.equal(await prisma.voiceClone.count({ where: { id: made.id } }), 0);
  assert.deepEqual((await prisma.aiEmployee.findUniqueOrThrow({ where: { id: using } })).providerOverrides, { tts: { connectionId: null }, stt: { connectionId: null } });
});
