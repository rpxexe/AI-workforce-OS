// Vonage adapter: application JWT, signed webhooks, NCCO answers, the L16 16 kHz stream with local pacing, marks and
// clear, and its REST calls against a fake API. No database.
import assert from "node:assert/strict";
import { createHash, createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { muLawToPcm, pcmToMuLaw, vonageJwt, vonageProvider, type MediaEvent } from "@workforce/telephony";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });

function fakeApi(answer: (url: string, init: RequestInit) => { status?: number; body?: unknown } = () => ({})) {
  const calls: { url: string; method: string; auth: string; body: string }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", auth: String((init.headers as Record<string, string> | undefined)?.authorization ?? ""), body: init.body === undefined ? "" : String(init.body) });
    const { status = 200, body = {} } = answer(String(url), init);
    return new Response(JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}
const make = (fetch?: typeof globalThis.fetch) => vonageProvider({ applicationId: "app-1", privateKey, signatureSecret: "sig-secret", api: "https://api.vonage.test", fetch });
const part = (token: string, i: number) => JSON.parse(Buffer.from(token.split(".")[i]!, "base64url").toString());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A webhook JWT as Vonage signs it. */
function signed(body: string, over: Record<string, unknown> = {}, secret = "sig-secret") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify({ iat: Math.floor(Date.now() / 1000), payload_hash: createHash("sha256").update(body).digest("hex"), ...over })).toString("base64url");
  return `Bearer ${h}.${p}.${createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`;
}

test("Vonage JWT: RS256 with application_id, iat, jti and a 15 minute exp, verifiable with the public key", () => {
  const token = vonageJwt("app-1", privateKey, 1_700_000_000_000);
  assert.deepEqual(part(token, 0), { alg: "RS256", typ: "JWT" });
  const claims = part(token, 1);
  assert.equal(claims.application_id, "app-1");
  assert.equal(claims.iat, 1_700_000_000);
  assert.equal(claims.exp, 1_700_000_900);
  assert.ok(claims.jti);
  const [h, p, s] = token.split(".");
  assert.equal(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, "base64url")), true);
});

test("Vonage webhooks: a valid signed JWT passes; wrong secret, changed body, stale iat, expired or alg none fail", () => {
  const vonage = make();
  const body = JSON.stringify({ uuid: "u1", status: "answered" });
  const check = (authorization: string | undefined, rawBody = body) => vonage.verifyWebhook({ url: "https://h.test/e", params: {}, rawBody, headers: { authorization } });
  assert.equal(check(signed(body)), true);
  assert.equal(check(signed(body, {}, "other")), false);
  assert.equal(check(signed(body), body + " "), false);
  assert.equal(check(signed(body, { iat: Math.floor(Date.now() / 1000) - 3600 })), false);
  assert.equal(check(signed(body, { exp: Math.floor(Date.now() / 1000) - 10 })), false);
  assert.equal(check(`Bearer ${Buffer.from('{"alg":"none"}').toString("base64url")}.e30.`), false);
  assert.equal(check(undefined), false);
  assert.equal(check("Bearer garbage"), false);
});

test("Vonage NCCO: inbound fields, the connect action, talk and hang up", () => {
  const vonage = make();
  assert.deepEqual(vonage.inboundOf?.({ uuid: "u1", from: "919800000001", to: "14155550100" }), { providerCallId: "u1", from: "+919800000001", to: "+14155550100" });
  assert.equal(vonage.markupType, "application/json");
  assert.deepEqual(JSON.parse(vonage.connectToStream("wss://h.test/voice/vonage/stream", { callId: "c1", token: "ab12" })), [
    { action: "connect", endpoint: [{ type: "websocket", uri: "wss://h.test/voice/vonage/stream", "content-type": "audio/l16;rate=16000", headers: { callId: "c1", token: "ab12" } }] },
  ]);
  assert.deepEqual(JSON.parse(vonage.sayAndHangUp("Bye")), [{ action: "talk", text: "Bye" }]);
});

test("Vonage status and dial results: the status table and duration", () => {
  const vonage = make();
  const table: Record<string, string | null> = {
    started: "QUEUED", ringing: "RINGING", answered: "IN_PROGRESS", completed: "COMPLETED", busy: "BUSY", timeout: "NO_ANSWER", failed: "FAILED", rejected: "FAILED", cancelled: "CANCELED", weird: null,
  };
  for (const [status, expected] of Object.entries(table)) assert.equal(vonage.statusOf({ uuid: "u1", status }).status, expected, status);
  assert.deepEqual(vonage.statusOf({ uuid: "u1", status: "completed", duration: "42" }), { providerCallId: "u1", status: "COMPLETED", durationSec: 42 });
  assert.equal(vonage.statusOf({ uuid: "u1", status: "ringing" }).durationSec, null);
  assert.deepEqual(vonage.dialResultOf?.({ status: "completed", duration: "30" }), { status: "COMPLETED", talkSec: 30 });
  assert.equal(vonage.dialResultOf?.({ status: "timeout" })?.status, "NO_ANSWER");
  assert.equal(vonage.dialResultOf?.({ status: "busy" })?.status, "BUSY");
  // Only the final status is a result: the legs's started, ringing and answered events are not.
  for (const status of ["started", "ringing", "answered"]) assert.equal(vonage.dialResultOf?.({ status }), null, status);
  assert.equal(vonage.hangUp, "[]");
  assert.equal(vonage.startsWithoutCallId, true);
});

test("Vonage media: the connected message starts the stream; a 640 byte L16 frame is 160 bytes of mu-law", () => {
  const vonage = make();
  assert.deepEqual(vonage.parseMedia(JSON.stringify({ event: "websocket:connected", "content-type": "audio/l16;rate=16000", callId: "c1", token: "ab12" })), {
    type: "start", streamId: "c1", providerCallId: "", parameters: { callId: "c1", token: "ab12" },
  });
  const frame = vonage.parseMedia("", Buffer.alloc(640));
  assert.equal(frame.type, "audio");
  assert.equal((frame as { audio: Buffer }).audio.length, 160);
  assert.deepEqual([...(frame as { audio: Buffer }).audio.subarray(0, 2)], [0xff, 0xff], "silence is mu-law 0xff");
  assert.deepEqual(vonage.parseMedia(JSON.stringify({ event: "websocket:cleared" })), { type: "other" });
  assert.deepEqual(vonage.parseMedia("not json"), { type: "other" });
});

test("Vonage audio: queued, paced at 20 ms frames of 640 bytes, marks fire behind their audio, clear drops the queue", async () => {
  const vonage = make();
  const sent: { at: number; frame: Buffer }[] = [];
  const events: MediaEvent[] = [];
  const t0 = Date.now();
  const detach = vonage.attach!("c1", { send: (m) => sent.push({ at: Date.now() - t0, frame: m as Buffer }), emit: (e) => events.push(e) });

  // 100 ms of mu-law (5 frames) and a mark; nothing is returned for the session to send itself.
  assert.deepEqual(vonage.audioMessage("c1", Buffer.alloc(800, 0xff)), []);
  assert.deepEqual(vonage.markMessage("c1", "m1"), []);
  await sleep(40);
  assert.ok(sent.length >= 2 && sent.length < 5, `paced, not burst: ${sent.length} frames after 40 ms`);
  assert.deepEqual(events, [], "the mark waits for its audio");
  await sleep(120);
  assert.equal(sent.length, 5);
  assert.ok(sent.every((s) => s.frame.length === 640));
  assert.ok(sent[4]!.at >= 70, `fifth frame no earlier than ~80 ms, was ${sent[4]!.at}`);
  assert.deepEqual(events, [{ type: "mark", name: "m1" }]);

  // A short tail is padded to a whole frame by the mark; clear drops everything not yet sent, marks included.
  vonage.audioMessage("c1", Buffer.alloc(8000, 0xff));
  await sleep(30);
  const before = sent.length;
  vonage.clearMessage("c1");
  vonage.markMessage("c1", "m2");
  await sleep(40);
  assert.ok(sent.length <= before + 1, "nothing more after clear");
  assert.ok(sent.length - 5 < 10, "the 500 ms queue was dropped");
  assert.deepEqual(events.map((e) => (e as { name: string }).name), ["m1", "m2"], "the mark queued after clear still fires; the one dropped by clear does not");
  detach();
});

test("Vonage REST: placeCall body, transfer NCCO, hang up, number ownership", async () => {
  const api = fakeApi((url) => {
    if (url.endsWith("/v1/calls")) return { status: 201, body: { uuid: "u9", status: "started" } };
    if (url.includes("rest.nexmo.com")) return { body: { count: 1, numbers: url.includes("pattern=919800000001") ? [{ msisdn: "919800000001", country: "IN" }] : [] } };
    return { status: 200 };
  });
  const vonage = make(api.fetch);
  const placed = await vonage.placeCall({ to: "+919800000001", from: "+14155550100", streamUrl: "", parameters: {}, statusCallbackUrl: "https://h.test/s?callId=c1", answerUrl: "https://h.test/a?callId=c1", timeLimitSec: 1860 });
  assert.deepEqual(placed, { providerCallId: "u9" });
  assert.equal(api.calls[0]!.url, "https://api.vonage.test/v1/calls");
  assert.equal(api.calls[0]!.method, "POST");
  assert.match(api.calls[0]!.auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(JSON.parse(api.calls[0]!.body), {
    to: [{ type: "phone", number: "919800000001" }],
    from: { type: "phone", number: "14155550100" },
    answer_url: ["https://h.test/a?callId=c1"],
    answer_method: "POST",
    event_url: ["https://h.test/s?callId=c1"],
    event_method: "POST",
    length_timer: 1860,
  });
  await assert.rejects(vonage.placeCall({ to: "+1", from: "+2", streamUrl: "", parameters: {}, statusCallbackUrl: "x", timeLimitSec: 60 }), /answer URL/);

  await vonage.transferCall("u9", "+14155550111", "https://h.test/t?transferId=x");
  assert.equal(api.calls[1]!.url, "https://api.vonage.test/v1/calls/u9");
  assert.equal(api.calls[1]!.method, "PUT");
  const transfer = JSON.parse(api.calls[1]!.body);
  assert.equal(transfer.action, "transfer");
  assert.equal(transfer.destination.type, "ncco");
  assert.deepEqual(transfer.destination.ncco[0].endpoint, [{ type: "phone", number: "14155550111" }]);
  assert.deepEqual(transfer.destination.ncco[0].eventUrl, ["https://h.test/t?transferId=x"]);

  await vonage.endCall("u9");
  assert.deepEqual(JSON.parse(api.calls[2]!.body), { action: "hangup" });

  // Without API key and secret the number is only recorded; with them the account must own it.
  assert.deepEqual(await vonage.configureNumber("+919800000001", { voiceUrl: "x", statusCallbackUrl: "y" }), { providerNumberId: "919800000001" });
  const checking = vonageProvider({ applicationId: "app-1", privateKey, signatureSecret: "s", apiKey: "k", apiSecret: "sec", fetch: api.fetch });
  assert.deepEqual(await checking.configureNumber("+919800000001", { voiceUrl: "x", statusCallbackUrl: "y" }), { providerNumberId: "919800000001" });
  await assert.rejects(checking.configureNumber("+14155550199", { voiceUrl: "x", statusCallbackUrl: "y" }), /not a number in this Vonage account/);
});

test("Vonage audio: samples survive mu-law and L16 16 kHz both ways; chunk boundaries are interpolated; a detached stream keeps no state", async () => {
  const vonage = make();
  const sent: Buffer[] = [];
  const detach = vonage.attach!("c1", { send: (m) => sent.push(m as Buffer), emit: () => {} });
  // A ramp, then a jump: 160 samples rising to 3000, then 160 samples of 6000, in chunks that split frames.
  const ulaw = Buffer.from([...Array.from({ length: 160 }, (_, i) => pcmToMuLaw(i * 19)), ...Array.from({ length: 160 }, () => pcmToMuLaw(6000))]);
  vonage.audioMessage("c1", ulaw.subarray(0, 100));
  vonage.audioMessage("c1", ulaw.subarray(100));
  await sleep(80);
  assert.equal(sent.length, 2);
  const pcm16 = Buffer.concat(sent);
  const at = (i: number) => pcm16.readInt16LE(i * 2);
  // Every second output sample is an input sample (16 kHz carries the 8 kHz samples unchanged).
  for (let i = 0; i < 320; i++) assert.equal(at(i * 2 + 1), muLawToPcm(ulaw[i]!), `sample ${i}`);
  // The chunk boundary (input sample 100) lies halfway between its neighbours, not repeated from the chunk before.
  assert.equal(at(200), (muLawToPcm(ulaw[99]!) + muLawToPcm(ulaw[100]!)) >> 1);
  // And back: a received frame is the same audio at 8 kHz.
  const back = (vonage.parseMedia("", sent[0]!) as { audio: Buffer }).audio;
  assert.equal(back.length, 160);
  for (let i = 1; i < 160; i++) assert.ok(Math.abs(muLawToPcm(back[i]!) - muLawToPcm(ulaw[i]!)) <= 400, `round trip ${i}`);

  detach();
  assert.deepEqual([vonage.audioMessage("c1", Buffer.alloc(160)), vonage.markMessage("c1", "m"), vonage.clearMessage("c1")], [[], [], []]);
  await sleep(40);
  assert.equal(sent.length, 2, "nothing is sent for a detached stream");
});
