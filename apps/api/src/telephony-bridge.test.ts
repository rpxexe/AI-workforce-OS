// No database: each provider's human bridge markup, click-to-call request, recording callback and download.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exotelProvider, omnidimensionProvider, plivoProvider, telnyxProvider, twilioProvider, vonageProvider, webTelephony, type BridgeOptions } from "@workforce/telephony";
import { generateKeyPairSync } from "node:crypto";

const O: BridgeOptions = {
  to: "+919811000002",
  notice: "This call is recorded.",
  actionUrl: "https://api.test/voice/x/transfer?transferId=t1",
  recordingUrl: "https://api.test/voice/x/recording?callId=c1",
  whisperUrl: "https://api.test/voice/x/notice?callId=c1",
  timeoutSec: 20,
};
const PLACE = { from: "+919811000001", first: "+919811000003", then: "+919811000002", answerUrl: "https://api.test/voice/x/bridge-answer?callId=c1", statusCallbackUrl: "https://api.test/voice/x/status?callId=c1", recordingUrl: O.recordingUrl, timeLimitSec: 600 };

type Sent = { url: string; init?: RequestInit };
const recorder = (answer: object = { sid: "CA1", uuid: "U1", Call: { Sid: "EX1" } }) => {
  const sent: Sent[] = [];
  const http = (async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), init });
    return String(url).includes("rec") ? new Response(Buffer.from("RIFFxxxxWAVE")) : Response.json(answer);
  }) as unknown as typeof fetch;
  return { sent, http };
};
const header = (s: Sent) => new Headers(s.init?.headers).get("authorization");

test("Twilio: <Say> notice, dual recording, whisper on <Number url>; click-to-call rings the salesperson with the answer URL", async () => {
  const { sent, http } = recorder();
  const t = twilioProvider({ accountSid: "AC1", authToken: "tok" }, "https://api.twilio.com", http);
  const m = t.bridgeMarkup!(O);
  assert.match(m, /<Say>This call is recorded.<\/Say><Dial /);
  assert.match(m, /record="record-from-answer-dual"/);
  assert.match(m, /timeout="20"/);
  assert.match(m, /action="https:\/\/api.test\/voice\/x\/transfer\?transferId=t1"/);
  assert.match(m, /recordingStatusCallback="https:\/\/api.test\/voice\/x\/recording\?callId=c1"/);
  assert.match(m, /<Number url="https:\/\/api.test\/voice\/x\/notice\?callId=c1" method="POST">\+919811000002<\/Number>/);
  assert.match(t.whisperMarkup!("Hi"), /<Say>Hi<\/Say>/);
  assert.deepEqual(t.bridgeRecordingOf!({ RecordingUrl: "https://api.twilio.com/rec/RE1", RecordingSid: "RE1" }), { recordingId: "RE1", url: "https://api.twilio.com/rec/RE1" });
  assert.equal(t.bridgeRecordingOf!({ CallSid: "CA1" }), null);

  assert.deepEqual(await t.placeBridge!(PLACE), { providerCallId: "CA1" });
  const form = new URLSearchParams(String(sent[0]!.init?.body));
  assert.equal(form.get("To"), PLACE.first);
  assert.equal(form.get("From"), PLACE.from);
  assert.equal(form.get("Url"), PLACE.answerUrl);

  const rec = await t.fetchRecording!("https://api.twilio.com/rec/RE1");
  assert.equal(sent[1]!.url, "https://api.twilio.com/rec/RE1.wav");
  assert.match(header(sent[1]!) ?? "", /^Basic /);
  assert.equal(rec.contentType, "audio/wav");
  // Another host gets no credentials.
  await t.fetchRecording!("https://files.example.com/rec.wav");
  assert.equal(header(sent[2]!), null);
  await assert.rejects(t.fetchRecording!("http://api.twilio.com/rec/RE1"), /not https/);
});

test("Telnyx: dual recording with tokened URLs and no whisper; click-to-call by Url", async () => {
  const { sent, http } = recorder();
  const t = telnyxProvider({ apiKey: "k", accountSid: "acct", applicationId: "app" }, "https://api.telnyx.com", http);
  const m = t.bridgeMarkup!(O);
  assert.match(m, /<Say>This call is recorded.<\/Say>/);
  assert.match(m, /record="record-from-answer-dual"/);
  assert.match(m, /transferId=t1&amp;token=/);
  assert.match(m, /callId=c1&amp;token=/);
  assert.match(m, /<Number>\+919811000002<\/Number>/);
  assert.equal(t.whisperMarkup, undefined);
  await t.placeBridge!(PLACE);
  const body = JSON.parse(String(sent[0]!.init?.body)) as Record<string, string>;
  assert.equal(body.To, PLACE.first);
  assert.match(body.Url!, /bridge-answer\?callId=c1&token=/);
});

test("Plivo: <Record> stereo wav before <Dial confirmSound>; RecordUrl", async () => {
  const { sent, http } = recorder({});
  const t = plivoProvider({ authId: "MA1", authToken: "tok" }, "https://api.plivo.com", http);
  const m = t.bridgeMarkup!(O);
  assert.match(m, /<Speak>This call is recorded.<\/Speak><Record startOnDialAnswer="true" recordChannelType="stereo" fileFormat="wav"/);
  assert.match(m, /callbackUrl="https:\/\/api.test\/voice\/x\/recording\?callId=c1"/);
  assert.match(m, /<Dial action="[^"]+transferId=t1" method="POST" timeout="20" confirmSound="[^"]+notice\?callId=c1"><Number>919811000002<\/Number><\/Dial>/);
  assert.deepEqual(t.bridgeRecordingOf!({ RecordUrl: "https://media.plivo.com/r.wav", RecordingID: "R1" }), { recordingId: "R1", url: "https://media.plivo.com/r.wav" });
  assert.deepEqual(await t.placeBridge!(PLACE), { providerCallId: null });
  const body = JSON.parse(String(sent[0]!.init?.body)) as Record<string, string>;
  assert.equal(body.to, "919811000003");
  assert.equal(body.answer_url, PLACE.answerUrl);
});

test("Vonage: talk, record split conversation 2 channels, connect with onAnswer whisper", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const { sent, http } = recorder();
  const t = vonageProvider({ applicationId: "app", privateKey, signatureSecret: "s", fetch: http });
  const ncco = JSON.parse(t.bridgeMarkup!(O)) as Record<string, unknown>[];
  assert.deepEqual(ncco.map((a) => a.action), ["talk", "record", "connect"]);
  assert.equal(ncco[1]!.split, "conversation");
  assert.equal(ncco[1]!.channels, 2);
  assert.deepEqual(ncco[1]!.eventUrl, [O.recordingUrl]);
  const connect = ncco[2] as { timeout: number; endpoint: { number: string; onAnswer: { url: string } }[]; eventUrl: string[] };
  assert.equal(connect.timeout, 20);
  assert.equal(connect.endpoint[0]!.number, "919811000002");
  assert.equal(connect.endpoint[0]!.onAnswer.url, O.whisperUrl);
  assert.deepEqual(connect.eventUrl, [O.actionUrl]);
  assert.deepEqual(t.bridgeRecordingOf!({ recording_url: "https://api.nexmo.com/v1/files/x", recording_uuid: "R1" }), { recordingId: "R1", url: "https://api.nexmo.com/v1/files/x" });
  await t.placeBridge!(PLACE);
  assert.equal((JSON.parse(String(sent[0]!.init?.body)) as { to: { number: string }[] }).to[0]!.number, "919811000003");
  await t.fetchRecording!("https://api.nexmo.com/v1/files/rec");
  assert.match(header(sent[1]!) ?? "", /^Bearer /);
});

test("Exotel: Calls/connect records dual; Programmable Connect JSON; RecordingUrl in the status callback", async () => {
  const { sent, http } = recorder();
  const t = exotelProvider({ apiKey: "k", apiToken: "t", accountSid: "acc" }, http);
  const answer = JSON.parse(t.bridgeMarkup!(O)) as { destination: { numbers: string[] }; record: boolean; recording_channels: string; max_ringing_duration: number };
  assert.deepEqual(answer.destination.numbers, [O.to]);
  assert.equal(answer.record, true);
  assert.equal(answer.recording_channels, "dual");
  assert.equal(answer.max_ringing_duration, 20);
  assert.deepEqual(await t.placeBridge!(PLACE), { providerCallId: "EX1" });
  const form = new URLSearchParams(String(sent[0]!.init?.body));
  assert.equal(form.get("From"), PLACE.first);
  assert.equal(form.get("To"), PLACE.then);
  assert.equal(form.get("CallerId"), PLACE.from);
  assert.equal(form.get("Record"), "true");
  assert.equal(form.get("RecordingChannels"), "dual");
  assert.deepEqual(t.bridgeRecordingOf!({ CallSid: "EX1", RecordingUrl: "https://recordings.exotel.com/r.mp3" }), { recordingId: "EX1", url: "https://recordings.exotel.com/r.mp3" });
});

test("OmniDimension and browser calls cannot bridge", () => {
  for (const t of [omnidimensionProvider({ apiKey: "k", agentId: 1 }), webTelephony()]) {
    assert.equal(t.bridgeMarkup, undefined);
    assert.equal(t.placeBridge, undefined);
  }
});
