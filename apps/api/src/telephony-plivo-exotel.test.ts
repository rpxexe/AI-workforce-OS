// Plivo and Exotel adapters: signatures and tokens, the stream protocols, Exotel's audio conversion and chunking,
// and their REST calls against fake APIs. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exotelNumber, exotelProvider, exotelToken, muLawToPcm, pcmToMuLaw, plivoProvider, plivoSignature, plivoV3Payload } from "@workforce/telephony";

function fakeApi(answer: (url: string, init: RequestInit) => { status?: number; body?: unknown }) {
  const calls: { url: string; method: string; body: string }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body === undefined ? "" : String(init.body) });
    const { status = 200, body = {} } = answer(String(url), init);
    return new Response(JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

test("Plivo V3: the signed string follows the SDK; a valid signature passes, a forged one or a changed parameter fails", () => {
  assert.equal(plivoV3Payload("https://h.test/voice/plivo/inbound", { To: "1", From: "2" }, "N"), "https://h.test/voice/plivo/inbound?From2To1.N");
  assert.equal(plivoV3Payload("https://h.test/a?callId=c1&b=2", { X: "1" }, "N"), "https://h.test/a?b=2&callId=c1.X1.N");
  assert.equal(plivoV3Payload("https://h.test/a", {}, "N"), "https://h.test/a.N");

  const plivo = plivoProvider({ authId: "MA1", authToken: "secret" });
  const url = "https://h.test/voice/plivo/c/conn1/inbound";
  const params = { CallUUID: "u1", From: "919800000001", To: "14155550100" };
  const signature = plivoSignature("secret", url, params, "nonce1");
  const headers = (sig: string) => ({ "x-plivo-signature-v3": sig, "x-plivo-signature-v3-nonce": "nonce1" });
  assert.equal(plivo.verifyWebhook({ url, params, rawBody: "", headers: headers(`other,${signature}`) }), true);
  assert.equal(plivo.verifyWebhook({ url, params: { ...params, To: "1" }, rawBody: "", headers: headers(signature) }), false);
  assert.equal(plivo.verifyWebhook({ url, params, rawBody: "", headers: { "x-plivo-signature-v3": signature } }), false);
  assert.deepEqual(plivo.inboundOf?.(params), { providerCallId: "u1", from: "+919800000001", to: "+14155550100" });
});

test("Plivo: stream markup, the stream protocol, status and dial results", () => {
  const plivo = plivoProvider({ authId: "MA1", authToken: "t" });
  const markup = plivo.connectToStream("wss://h.test/voice/plivo/stream", { callId: "c1", token: "ab12" });
  assert.match(markup, /<Stream bidirectional="true" keepCallAlive="true" contentType="audio\/x-mulaw;rate=8000" extraHeaders="callId=c1,token=ab12">wss:\/\/h\.test\/voice\/plivo\/stream<\/Stream>/);
  assert.match(markup, /<Speak>.*<\/Speak><Hangup\/><\/Response>$/);

  const start = plivo.parseMedia(JSON.stringify({ event: "start", start: { callId: "u1", streamId: "s1" }, extra_headers: "callId=c1;token=ab12" }));
  assert.deepEqual(start, { type: "start", streamId: "s1", providerCallId: "u1", parameters: { callId: "c1", token: "ab12" } });
  assert.deepEqual(plivo.parseMedia(JSON.stringify({ event: "media", media: { track: "inbound", payload: "AAE=" } })), { type: "audio", audio: Buffer.from([0, 1]) });
  assert.deepEqual(plivo.parseMedia(JSON.stringify({ event: "playedStream", streamId: "s1", name: "m1" })), { type: "mark", name: "m1" });
  assert.deepEqual(JSON.parse(plivo.audioMessage("s1", Buffer.from([1])) as string), { event: "playAudio", media: { contentType: "audio/x-mulaw", sampleRate: 8000, payload: "AQ==" } });
  assert.deepEqual(JSON.parse(plivo.markMessage("s1", "m1") as string), { event: "checkpoint", streamId: "s1", name: "m1" });

  assert.deepEqual(plivo.statusOf({ CallUUID: "u1", CallStatus: "completed", BillDuration: "42" }), { providerCallId: "u1", status: "COMPLETED", durationSec: 42 });
  assert.deepEqual(plivo.statusOf({ CallUUID: "u1", CallStatus: "timeout" }), { providerCallId: "u1", status: "NO_ANSWER", durationSec: null });
  assert.deepEqual(plivo.dialResultOf?.({ DialStatus: "completed", DialBLegDuration: "30" }), { status: "COMPLETED", talkSec: 30 });
  assert.match(plivo.dialMarkup?.("+14155550111", "https://h.test/t?transferId=x") ?? "", /<Dial action="https:\/\/h\.test\/t\?transferId=x" method="POST" timeout="25"><Number>14155550111<\/Number><\/Dial>/);
});

test("Plivo REST: calls carry the answer URL, transfers point at /dial, numbers get an application", async () => {
  const api = fakeApi((url, init) => {
    if (url.endsWith("/Application/")) return { status: 201, body: { app_id: "app9" } };
    if (url.includes("/Number/") && init.method === "GET") return url.includes("999") ? { status: 404, body: { error: "not found" } } : { body: { number: "14155550100" } };
    return { status: 201, body: { request_uuid: "r1", message: "call fired" } };
  });
  const plivo = plivoProvider({ authId: "MA1", authToken: "t" }, "https://api.plivo.test", api.fetch);
  const placed = await plivo.placeCall({ to: "+919800000001", from: "+14155550100", streamUrl: "", parameters: {}, statusCallbackUrl: "https://h.test/s?callId=c1", answerUrl: "https://h.test/a?callId=c1", timeLimitSec: 1860 });
  assert.equal(placed.providerCallId, null);
  const call = JSON.parse(api.calls[0]!.body);
  assert.deepEqual([call.to, call.from, call.answer_url, call.hangup_url], ["919800000001", "14155550100", "https://h.test/a?callId=c1", "https://h.test/s?callId=c1"]);

  await plivo.transferCall("u1", "+14155550111", "https://h.test/voice/plivo/c/k/transfer?transferId=t1");
  assert.deepEqual(JSON.parse(api.calls[1]!.body), { legs: "aleg", aleg_url: "https://h.test/voice/plivo/c/k/dial?transferId=t1", aleg_method: "POST" });

  assert.deepEqual(await plivo.configureNumber("+14155550100", { voiceUrl: "https://h.test/in", statusCallbackUrl: "https://h.test/st" }), { providerNumberId: "app9" });
  assert.deepEqual(JSON.parse(api.calls.at(-1)!.body), { app_id: "app9" });
  await assert.rejects(plivo.configureNumber("+999", { voiceUrl: "x", statusCallbackUrl: "y" }), /not a number in this Plivo account/);
  await plivo.endCall("");
  assert.ok(!api.calls.some((c) => c.method === "DELETE"), "never DELETE /Call/ without an id: that ends every call");
});

test("Plivo: voicemail detection posts to our URL; Machine=true|false reads as machine or human", async () => {
  const api = fakeApi(() => ({ status: 201, body: { request_uuid: "r1" } }));
  const plivo = plivoProvider({ authId: "MA1", authToken: "t" }, "https://api.plivo.test", api.fetch);
  const base = { to: "+919800000001", from: "+14155550100", streamUrl: "", parameters: {}, statusCallbackUrl: "https://h.test/s", answerUrl: "https://h.test/a", timeLimitSec: 660 };
  await plivo.placeCall({ ...base, machineDetection: { callbackUrl: "https://h.test/voice/plivo/amd?callId=c1" } });
  await plivo.placeCall(base);
  const [withAmd, without] = api.calls.map((c) => JSON.parse(c.body));
  assert.deepEqual([withAmd.machine_detection, withAmd.machine_detection_url, withAmd.machine_detection_method], ["true", "https://h.test/voice/plivo/amd?callId=c1", "POST"]);
  assert.equal("machine_detection" in without, false);
  assert.deepEqual(plivo.answeredByOf?.({ CallUUID: "u1", Machine: "true" }), { providerCallId: "u1", result: "machine", beepDone: false });
  assert.deepEqual(plivo.answeredByOf?.({ CallUUID: "u1", Machine: "false" }), { providerCallId: "u1", result: "human", beepDone: false });
  assert.equal(plivo.answeredByOf?.({ CallUUID: "u1" }), null);
});

test("mu-law and PCM convert both ways within mu-law's precision", () => {
  for (const s of [0, 100, -100, 1000, -1000, 12345, -32768, 32767]) {
    const back = muLawToPcm(pcmToMuLaw(s));
    assert.ok(Math.abs(back - s) <= Math.max(8, Math.abs(s) / 16), `${s} -> ${back}`);
  }
  assert.equal(muLawToPcm(0xff), 0); // mu-law silence
});

test("Exotel: URL tokens, stream start with numbers, PCM converted, audio sent in whole 100 ms chunks", () => {
  const exotel = exotelProvider({ apiKey: "k", apiToken: "tok", accountSid: "acme" });
  const token = exotelToken("tok");
  assert.equal(exotel.verifyStream?.(`wss://h.test/voice/exotel/c/x/stream?token=${token}`), true);
  assert.equal(exotel.verifyStream?.("wss://h.test/voice/exotel/c/x/stream?token=nope"), false);
  assert.equal(exotel.verifyWebhook({ url: "https://h.test/s", params: {}, rawBody: "", headers: {} }), false);

  const start = exotel.parseMedia(
    JSON.stringify({ event: "start", stream_sid: "s1", start: { call_sid: "c9", from: "09800000001", to: "08047000000", custom_parameters: { token }, media_format: { encoding: "raw", sample_rate: "8000" } } }),
  );
  // The Voicebot applet sends the URL's token as a parameter; the stream route checks it as the URL would be.
  assert.deepEqual(start, { type: "start", streamId: "s1", providerCallId: "c9", parameters: { token }, from: "+919800000001", to: "+918047000000" });
  assert.equal(exotel.verifyStream?.(`https://h.test/?token=${encodeURIComponent(start.type === "start" ? start.parameters.token! : "")}`), true);

  const pcm = Buffer.alloc(640);
  pcm.writeInt16LE(1000, 0);
  const audio = exotel.parseMedia(JSON.stringify({ event: "media", stream_sid: "s1", media: { payload: pcm.toString("base64") } }));
  assert.equal(audio.type === "audio" && audio.audio.length, 320);

  // 300 samples: too little to send; 600 more: 880 buffered, 800 sent (5 frames), 80 kept.
  assert.deepEqual(exotel.audioMessage("s1", Buffer.alloc(300, 0xff)), []);
  const sent = exotel.audioMessage("s1", Buffer.alloc(600, 0xff)) as string[];
  assert.equal(Buffer.from(JSON.parse(sent[0]!).media.payload, "base64").length, 1600); // 800 samples as 16-bit PCM
  // The mark flushes the rest padded to 100 ms, then the mark itself.
  const marked = exotel.markMessage("s1", "m1") as string[];
  assert.equal(marked.length, 2);
  assert.equal(Buffer.from(JSON.parse(marked[0]!).media.payload, "base64").length, 1600);
  assert.deepEqual(JSON.parse(marked[1]!), { event: "mark", stream_sid: "s1", mark: { name: "m1" } });
  // A clear drops what was buffered.
  exotel.audioMessage("s1", Buffer.alloc(100, 0xff));
  exotel.clearMessage("s1");
  assert.equal((exotel.markMessage("s1", "m2") as string[]).length, 1);

  assert.equal(exotelNumber("+919800000001"), "+919800000001");
  assert.equal(exotelNumber("919800000001"), "+919800000001");
  assert.equal(exotelNumber("9800000001"), "+919800000001");
});

test("Exotel REST: outbound calls run the flow with a tokened JSON status callback; no transfer", async () => {
  const api = fakeApi(() => ({ body: { Call: { Sid: "c9" } } }));
  const exotel = exotelProvider({ apiKey: "k", apiToken: "tok", accountSid: "acme", appId: "321", host: "api.in.exotel.com" }, api.fetch);
  const placed = await exotel.placeCall({ to: "+919800000001", from: "+918047000000", streamUrl: "", parameters: {}, statusCallbackUrl: "https://h.test/voice/exotel/c/x/status?callId=c1", timeLimitSec: 1860 });
  assert.equal(placed.providerCallId, "c9");
  assert.equal(api.calls[0]!.url, "https://api.in.exotel.com/v1/Accounts/acme/Calls/connect.json");
  const form = new URLSearchParams(api.calls[0]!.body);
  assert.deepEqual([form.get("From"), form.get("CallerId"), form.get("Url")], ["+919800000001", "+918047000000", "http://my.exotel.com/acme/exoml/start_voice/321"]);
  assert.equal(form.get("StatusCallbackContentType"), "application/json");
  assert.equal(exotel.verifyWebhook({ url: form.get("StatusCallback")!, params: {}, rawBody: "", headers: {} }), true);
  assert.deepEqual(exotel.statusOf({ CallSid: "c9", Status: "completed", ConversationDuration: "61" }), { providerCallId: "c9", status: "COMPLETED", durationSec: 61 });
  await assert.rejects(exotel.transferCall("c9", "+1", "x"), /cannot transfer/);
  await assert.rejects(exotelProvider({ apiKey: "k", apiToken: "t", accountSid: "a" }).placeCall({ to: "+1", from: "+2", streamUrl: "", parameters: {}, statusCallbackUrl: "https://h.test/s", timeLimitSec: 60 }), /App ID/);
});
