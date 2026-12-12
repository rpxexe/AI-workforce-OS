// Phase C, call quality: fillers, tones, the noise meter, greeting variables, knowledge terms and the call prompt lines.
// No database needed.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { cutOffAt, systemPrompt } from "@workforce/agent-runtime";
import { defaultCallSettings, defaultEmployeeConfig } from "@workforce/shared";
import { elevenLabsProvider, type TTSProvider } from "@workforce/tts";
import { fallbackTTS } from "@workforce/providers";
import { dtmfTones, gateNoise, NoiseMeter, ringTone } from "./voice/ambient.ts";
import { BACKCHANNEL_PHRASES, FILLER_AFTER_MS, Fillers, whenLate } from "./voice/fillers.ts";
import { Speaker } from "./voice/speaker.ts";
import { greetingText, knowledgeTermsOf } from "./voice/session.ts";

test("the filler plays only when the reply is late", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let played = 0;
    // Audio arrived before 700 ms: no filler.
    let firstAudio: number | null = null;
    whenLate(() => firstAudio === null, () => played++);
    mock.timers.tick(FILLER_AFTER_MS - 1);
    firstAudio = Date.now();
    mock.timers.tick(1);
    assert.equal(played, 0);

    // Still silent at 700 ms: one filler.
    whenLate(() => true, () => played++);
    mock.timers.tick(FILLER_AFTER_MS);
    assert.equal(played, 1);

    // The turn finished (cancelled) before 700 ms: none.
    const cancel = whenLate(() => true, () => played++);
    mock.timers.tick(100);
    cancel();
    mock.timers.tick(FILLER_AFTER_MS);
    assert.equal(played, 1);
  } finally {
    mock.timers.reset();
  }
});

test("filler clips are synthesized once per voice and language, and rotate", async () => {
  const asked: string[] = [];
  const tts: TTSProvider = {
    name: "fake",
    voice: `v-${Math.random()}`,
    synthesize(text) {
      asked.push(text);
      return (async function* () {
        yield Buffer.from(text);
      })();
    },
  };
  const a = new Fillers(tts);
  a.warm("en");
  new Fillers(tts).warm("en");
  await new Promise((r) => setImmediate(r));
  assert.equal(asked.length, 3, "each English phrase once, shared by both calls");
  const first = a.next("en");
  const second = a.next("en");
  assert.ok(first && second && first.text !== second.text);
  assert.equal(first.audio.toString(), first.text);
  assert.equal(a.next("ja"), null, "no phrases in that language: no filler");
});

test("cached fillers are kept per connection and voice: two organizations never share one", () => {
  const tts: TTSProvider = { name: "elevenlabs", synthesize: async function* () {} };
  const of = (connectionId: string | null, model?: string) => fallbackTTS([{ key: "k", provider: "elevenlabs", connectionId, value: tts, model }], () => {}).voice;
  assert.notEqual(of("org-a-conn"), of("org-b-conn"));
  assert.notEqual(of("conn", "voice-1"), of("conn", "voice-2"));
  assert.equal(of(null), "platform/");
});

test("ring and touch tones have the right lengths", () => {
  assert.equal(ringTone(3).length, 24_000);
  // 150 ms tone + 100 ms gap per digit at 8 kHz.
  assert.equal(dtmfTones("12#").length, 3 * 2000);
});

test("noise meter reads the quiet floor between words", () => {
  const meter = new NoiseMeter();
  assert.equal(meter.level(), null);
  // 2 s of the quietest mu-law value (silence), then a loud tone.
  meter.add(Buffer.alloc(16_000, 0xff));
  meter.add(dtmfTones("5555"));
  const level = meter.level();
  assert.ok(level !== null && level <= -60, `quiet floor, got ${level}`);
});

test("greetings fill {{variables}} and drop unknown ones", () => {
  assert.equal(greetingText("Hi {{customer_name}}, this is Asha about {{plan}}.", { customer_name: "Ravi" }, { plan: "Gold" }), "Hi Ravi, this is Asha about Gold.");
  assert.equal(greetingText("Hi {{customer_name}}, this is Asha.", null, undefined), "Hi, this is Asha.");
});

test("knowledge terms: names used mid-sentence at least twice", () => {
  const terms = knowledgeTermsOf(["Our plan Avodah Gold costs less. Buy Avodah Gold today.", "The office is in Pune. Visit Pune soon. This is it."]);
  assert.deepEqual(terms.sort(), ["Avodah Gold", "Pune"]);
});

test("hesitations and the end-call condition reach the phone prompt only", () => {
  const employee = { ...defaultEmployeeConfig(), name: "Asha", role: "Sales", calls: { ...defaultCallSettings(), hesitations: true, endCallWhen: "the caller booked a visit" } };
  const voice = systemPrompt(employee, [], undefined, false, "voice");
  assert.match(voice, /"um"/);
  assert.match(voice, /End the call when: the caller booked a visit/);
  assert.doesNotMatch(systemPrompt(employee, [], undefined, false, "whatsapp"), /End the call when/);
});

test("noise reduction silences frames near the background floor and keeps louder ones", () => {
  const meter = new NoiseMeter();
  // A quiet hum (the floor) then a loud ring tone (speech).
  const quiet = Buffer.alloc(16_000, 0xfe);
  meter.add(quiet);
  meter.add(ringTone(1));
  const floor = meter.level();
  assert.ok(floor !== null);
  assert.equal(gateNoise(quiet.subarray(0, 160), floor).every((b) => b === 0xff), true, "hum becomes silence");
  const loud = ringTone(1).subarray(0, 160);
  assert.deepEqual(gateNoise(loud, floor), loud, "speech-level audio passes unchanged");
  assert.equal(gateNoise(loud, null), loud, "before the floor is known, nothing changes");
});

test("listening sounds use their own phrases, in the call's language", async () => {
  const tts: TTSProvider = { name: "fake", voice: `v-${Math.random()}`, synthesize: (text) => (async function* () { yield Buffer.from(text); })() };
  const sounds = new Fillers(tts, {}, BACKCHANNEL_PHRASES);
  sounds.warm("hi-en");
  await new Promise((r) => setImmediate(r));
  assert.ok(BACKCHANNEL_PHRASES["hi-en"]!.includes(sounds.next("hi-en")!.text));
});

test("ElevenLabs gets stability and style for an expressiveness preset, and no voice settings by default", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fake = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(new Uint8Array([1]));
  }) as typeof fetch;
  const tts = elevenLabsProvider({ apiKey: "k", voiceId: "v", fetch: fake });
  const say = async (style: object) => {
    for await (const chunk of tts.synthesize("Hi.", { language: "en", signal: AbortSignal.timeout(5000), ...style })) assert.ok(chunk.length > 0);
  };
  await say({});
  await say({ expressiveness: "lively", speed: 1.1 });
  assert.equal(bodies[0]!.voice_settings, undefined);
  assert.deepEqual(bodies[1]!.voice_settings, { speed: 1.1, stability: 0.3, style: 0.35 });
});

test("a speaker knows which sentences the caller heard before cutting in", async () => {
  const marks: string[] = [];
  const tts: TTSProvider = { name: "fake", synthesize: (text) => (async function* () { yield Buffer.from(text); })() };
  const speaker = new Speaker(tts, "en", { audio: () => {}, mark: (m) => marks.push(m), clear: () => {} }, () => {});
  speaker.push("Your order ships today. It arrives Friday. ");
  speaker.end();
  while (marks.length < 2) await new Promise((r) => setImmediate(r));
  speaker.heard(marks[0]!);
  speaker.interrupt();
  assert.equal(speaker.heardText, "Your order ships today.");
});

test("the model sees a cut-off reply only as far as the caller heard it", () => {
  const history = [
    { role: "user" as const, content: "When does it ship?" },
    { role: "assistant" as const, content: "Your order ships today. It arrives Friday." },
  ];
  assert.equal((cutOffAt(history, "Your order ships today.")[1] as { content: string }).content, "Your order ships today. —");
  assert.equal((cutOffAt(history, "")[1] as { content: string }).content, "—");
  assert.equal(cutOffAt(history, undefined), history);
});
