// Ambient sound on calls: generated tones, uploaded WAV loops, the paced mixer, and the upload routes
// (the routes need the database: pnpm infra:up).
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type AmbientAudio, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { adminOf, deleteOrgs, memberOf, newOrg, testApp } from "./testing.ts";
import { AmbientError, loopFromWav, officeTone, PacedMixer, roomTone } from "./voice/ambient.ts";

/** A PCM WAV file of `seconds` of a quiet tone. */
const wav = ({ rate = 8000, channels = 1, bits = 16, seconds = 1 } = {}) => {
  const frames = Math.round(rate * seconds);
  const data = frames * channels * (bits / 8);
  const out = Buffer.alloc(44 + data);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + data, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * channels * (bits / 8), 28);
  out.writeUInt16LE(channels * (bits / 8), 32);
  out.writeUInt16LE(bits, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(data, 40);
  if (bits === 16) for (let i = 0; i < frames * channels; i++) out.writeInt16LE(Math.round(Math.sin(i / 10) * 1000), 44 + i * 2);
  return out;
};

test("roomTone and officeTone: 8000 bytes a second, the same for a seed, not silent", () => {
  const a = roomTone(1, 1);
  assert.equal(a.length, 8000);
  assert.deepEqual(a, roomTone(1, 1));
  assert.notDeepEqual(a, roomTone(1, 2));
  assert.ok(a.some((b) => b !== 0xff && b !== 0x7f), "room tone is not silence");
  const o = officeTone(3, 1);
  assert.equal(o.length, 24000);
  assert.deepEqual(o, officeTone(3, 1));
  assert.notDeepEqual(o, roomTone(3, 1), "the office has clicks over the room");
});

test("loopFromWav: any rate and channel count to 8 kHz mono; only 16-bit PCM, at most 60 s", () => {
  assert.equal(loopFromWav(wav({ rate: 16000, channels: 2 })).length, 8000);
  assert.equal(loopFromWav(wav({ rate: 44100, seconds: 2 })).length, 16000);
  assert.throws(() => loopFromWav(wav({ bits: 24 })), (e) => e instanceof AmbientError && e.message === "Upload a 16-bit PCM WAV file");
  assert.throws(() => loopFromWav(Buffer.from("not a wav file at all")), AmbientError);
  assert.throws(() => loopFromWav(wav({ seconds: 61 })), AmbientError);
  assert.throws(() => loopFromWav(wav({ seconds: 0 })), AmbientError);
  // A tiny sample rate would turn each input sample into thousands of output samples: refused from the header.
  const started = Date.now();
  assert.throws(() => loopFromWav(wav({ rate: 1, seconds: 10_000 })), AmbientError);
  assert.throws(() => loopFromWav(wav({ rate: 96_000 })), AmbientError);
  assert.throws(() => loopFromWav(wav({ channels: 3 })), AmbientError);
  assert.ok(Date.now() - started < 200, "refused before converting");
});

test("PacedMixer: one 160-byte frame every 20 ms; speech goes out in order, its mark after its bytes", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  const out = { frames: [] as Buffer[], events: [] as string[] };
  const mixer = new PacedMixer(
    { audio: (b) => (out.frames.push(Buffer.from(b)), out.events.push("audio")), mark: (n) => out.events.push(`mark:${n}`), clear: () => out.events.push("clear") },
    roomTone(1, 1),
    0,
  );
  try {
    const speech = Buffer.alloc(480);
    for (let i = 0; i < speech.length; i++) speech[i] = i % 0x7e; // mu-law bytes that survive a decode and encode
    mixer.audio(speech.subarray(0, 200));
    mixer.audio(speech.subarray(200));
    mixer.mark("m");
    mock.timers.tick(40);
    assert.deepEqual(out.events, ["audio", "audio"], "no mark before its bytes were sent");
    mock.timers.tick(20);
    assert.deepEqual(out.events, ["audio", "audio", "audio", "mark:m"]);
    assert.ok(out.frames.every((f) => f.length === 160));
    assert.deepEqual(Buffer.concat(out.frames), speech);
    // Nothing to say: ambient (here silence at volume 0) keeps flowing.
    mock.timers.tick(40);
    assert.equal(out.frames.length, 5);
    assert.ok(out.frames[4]!.every((b) => b === 0xff));

    // clear() drops queued speech and its marks; ambient goes on.
    mixer.audio(Buffer.alloc(800, 0x10));
    mixer.mark("dropped");
    mixer.clear();
    assert.equal(out.events.at(-1), "clear");
    mock.timers.tick(20);
    assert.ok(out.frames[5]!.every((b) => b === 0xff), "cleared speech is not sent");
    mock.timers.tick(200);
    assert.ok(!out.events.includes("mark:dropped"));

    mixer.stop();
    const sent = out.frames.length;
    mock.timers.tick(100);
    assert.equal(out.frames.length, sent, "stopped");
  } finally {
    mixer.stop();
    mock.timers.reset();
  }
});

test("PacedMixer: ambient at a volume is mixed under speech and fills silence", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  const frames: Buffer[] = [];
  const mixer = new PacedMixer({ audio: (b) => frames.push(Buffer.from(b)), mark: () => {}, clear: () => {} }, roomTone(1, 1), 100);
  try {
    mock.timers.tick(20);
    assert.ok(frames[0]!.some((b) => b !== 0xff && b !== 0x7f), "ambient is heard with no speech");
    const speech = Buffer.alloc(160, 0x20);
    mixer.audio(speech);
    mock.timers.tick(20);
    assert.notDeepEqual(frames[1], speech, "speech has the ambient mixed in");
  } finally {
    mixer.stop();
    mock.timers.reset();
  }
});

// The upload routes.
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof testApp>>;
let ws = "";
let employeeId = "";
before(async () => {
  app = await testApp();
  ws = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(orgA) })).json<Workspace[]>()[0]!.id;
  await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(orgB) });
  const res = await app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(orgA), payload: { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Support" } });
  assert.equal(res.statusCode, 201, res.payload);
  employeeId = res.json<EmployeeDetail>().id;
});
after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

const upload = (data: Buffer, headers = adminOf(orgA), path = `/workspaces/${ws}/employees/${employeeId}/ambient`) => {
  const b = "XBOUNDARYX";
  const payload = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="loop.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return app.inject({ method: "PUT", url: path, headers: { ...headers, "content-type": `multipart/form-data; boundary=${b}` }, payload });
};

test("ambient upload: admins only, WAV only, 2 MB at most, stored as mu-law; members read; other organizations see nothing", async () => {
  const path = `/workspaces/${ws}/employees/${employeeId}/ambient`;
  assert.deepEqual((await app.inject({ method: "GET", url: path, headers: memberOf(orgA) })).json(), { seconds: null });
  assert.equal((await upload(wav(), memberOf(orgA))).statusCode, 403);
  assert.equal((await upload(wav(), adminOf(orgB), path.replace(ws, (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(orgB) })).json<Workspace[]>()[0]!.id))).statusCode, 404);
  const bad = await upload(wav({ bits: 24 }));
  assert.equal(bad.statusCode, 400);
  assert.match(bad.payload, /16-bit PCM WAV/);
  assert.equal((await upload(Buffer.alloc(2 * 1024 * 1024 + 10))).statusCode, 413);

  const ok = await upload(wav({ rate: 16000, seconds: 2 }));
  assert.equal(ok.statusCode, 200, ok.payload);
  assert.deepEqual(ok.json<AmbientAudio>(), { seconds: 2 });
  const row = await prisma.employeeAmbientAudio.findUniqueOrThrow({ where: { employeeId } });
  assert.equal(row.audio.length, 16000);
  assert.equal(row.organizationId, (await prisma.aiEmployee.findUniqueOrThrow({ where: { id: employeeId } })).organizationId);

  // Near the 2 MB cap: about 1.5 MB of 44.1 kHz mono, 17 s.
  const big = wav({ rate: 44100, seconds: 17 });
  assert.ok(big.length > 1.4 * 1024 * 1024);
  const large = await upload(big);
  assert.equal(large.statusCode, 200, large.payload);
  assert.deepEqual(large.json<AmbientAudio>(), { seconds: 17 });
  assert.equal((await upload(wav({ rate: 1, seconds: 10_000 }))).statusCode, 400);
  assert.deepEqual((await app.inject({ method: "GET", url: path, headers: memberOf(orgA) })).json(), { seconds: 17 });

  assert.equal((await app.inject({ method: "DELETE", url: path, headers: memberOf(orgA) })).statusCode, 403);
  assert.equal((await app.inject({ method: "DELETE", url: path, headers: adminOf(orgA) })).statusCode, 204);
  assert.equal(await prisma.employeeAmbientAudio.count({ where: { employeeId } }), 0);
  assert.deepEqual((await app.inject({ method: "GET", url: path, headers: memberOf(orgA) })).json(), { seconds: null });
});
