// No database (run with any DATABASE_URL: nothing connects). The routing webhook client and the recording splitter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { signWebhook } from "./public/webhooks.ts";
import { askRouting, monoWav, recordingLink, recordingLinkValid, speechSegments, splitWav } from "./voice/bridge.ts";

const SECRET = `whsec_${Buffer.from("routing-secret-routing-secret!!").toString("base64")}`;
const URL_ = "https://93.184.216.34/route";
const answer = (status: number, body: string | object, delayMs = 0) =>
  (async (_url: string, init?: RequestInit) => {
    if (delayMs) await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delayMs);
      init?.signal?.addEventListener("abort", () => (clearTimeout(t), reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }))));
    });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;

test("askRouting: a signed POST; a valid answer bridges", async () => {
  let seen: { headers: Headers; body: string } | undefined;
  const fetch: typeof globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    seen = { headers: new Headers(init?.headers), body: String(init?.body) };
    return Response.json({ to: "+919811000002", salespersonId: "rahul-01", metadata: { lead: 7 } });
  }) as unknown as typeof fetch;
  const r = await askRouting({ url: URL_, secret: SECRET, fetch, body: { event: "call.routing", callId: "c1" } });
  assert.equal(r.outcome, "bridge");
  assert.ok(r.outcome === "bridge" && r.to === "+919811000002" && r.salespersonId === "rahul-01");
  assert.deepEqual(r.outcome === "bridge" && r.metadata, { lead: 7 });
  const id = seen!.headers.get("webhook-id")!;
  const ts = Number(seen!.headers.get("webhook-timestamp"));
  assert.equal(seen!.headers.get("webhook-signature"), signWebhook(SECRET, id, ts, seen!.body));
});

test("askRouting: no number, a bad number, errors, junk, oversize and slowness all fall back", async () => {
  assert.equal((await askRouting({ url: URL_, secret: SECRET, fetch: answer(200, { to: null }), body: {} })).outcome, "no_number");
  assert.equal((await askRouting({ url: URL_, secret: SECRET, fetch: answer(200, { to: "12345" }), body: {} })).outcome, "no_number");
  const failed = await askRouting({ url: URL_, secret: SECRET, fetch: answer(500, "down"), body: {} });
  assert.deepEqual([failed.outcome, failed.status], ["error", 500]);
  assert.equal((await askRouting({ url: URL_, secret: SECRET, fetch: answer(200, "<html>"), body: {} })).outcome, "error");
  assert.equal((await askRouting({ url: URL_, secret: SECRET, fetch: answer(200, { to: "+919811000002", pad: "x".repeat(20_000) }), body: {} })).outcome, "error");
  const slow = await askRouting({ url: URL_, secret: SECRET, fetch: answer(200, { to: "+919811000002" }, 500), body: {}, timeoutMs: 50 });
  assert.equal(slow.outcome, "timeout");
  assert.ok(slow.latencyMs < 400);
  const thrown = (async () => {
    throw new Error("private address");
  }) as unknown as typeof fetch;
  assert.equal((await askRouting({ url: URL_, secret: SECRET, fetch: thrown, body: {} })).outcome, "error");
});

/** A 2-channel 16-bit WAV: `left` and `right` as sample arrays. */
function stereoWav(left: Int16Array, right: Int16Array, rate: number) {
  const data = left.length * 4;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(data, 40);
  for (let i = 0; i < left.length; i++) {
    wav.writeInt16LE(left[i]!, 44 + i * 4);
    wav.writeInt16LE(right[i]!, 46 + i * 4);
  }
  return wav;
}
/** `ms` of a loud tone where `on` says so, silence elsewhere: [start, end] ms pairs. */
const tone = (ms: number, rate: number, on: [number, number][]) =>
  Int16Array.from({ length: (ms * rate) / 1000 }, (_, i) => (on.some(([a, b]) => i >= (a * rate) / 1000 && i < (b * rate) / 1000) ? (i % 2 ? 8000 : -8000) : 0));

test("splitWav and speechSegments: two people, each found where they spoke; short pauses joined", () => {
  const rate = 8000;
  const left = tone(5000, rate, [[0, 1000], [1300, 2000]]); // 300 ms pause: one segment
  const right = tone(5000, rate, [[3000, 4000]]);
  const split = splitWav(stereoWav(left, right, rate))!;
  assert.equal(split.sampleRate, rate);
  assert.equal(split.channels.length, 2);
  assert.deepEqual(speechSegments(split.channels[0]!, rate), [{ startMs: 0, endMs: 2100 }]);
  assert.deepEqual(speechSegments(split.channels[1]!, rate), [{ startMs: 2900, endMs: 4100 }]);
  // Two bursts a second apart stay two segments.
  assert.equal(speechSegments(tone(4000, rate, [[0, 500], [1500, 2000]]), rate).length, 2);
  assert.equal(splitWav(Buffer.from("ID3 not a wav")), null);
  assert.deepEqual(splitWav(monoWav(left, rate))!.channels[0]!.slice(0, 4), left.slice(0, 4));
});

test("recording links: signed, expiring, bound to the call", () => {
  const link = new URL(recordingLink("https://api.test/", "s", "call1", 1_000_000));
  assert.equal(link.pathname, "/voice/recordings/call1");
  const exp = Number(link.searchParams.get("exp"));
  const sig = link.searchParams.get("sig")!;
  assert.ok(recordingLinkValid("s", "call1", exp, sig, 1_000_000));
  assert.ok(!recordingLinkValid("s", "call2", exp, sig, 1_000_000));
  assert.ok(!recordingLinkValid("s", "call1", exp, sig, (exp + 1) * 1000));
  assert.ok(!recordingLinkValid("s", "call1", exp, "bad", 1_000_000));
});
