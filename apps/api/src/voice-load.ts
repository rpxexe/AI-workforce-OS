// Voice load test: how many calls one API process holds at once. Never imported by the server.
//
// The real API (buildApp: routes, stream session, runTurn, Postgres) runs in this process with fake
// STT, TTS and model that answer with set delays, so only our server is measured, not the vendors.
// Fake callers run in a child process (same file, "callers" mode) so their work does not count
// against the server's event loop. Each caller rings the Twilio inbound webhook, opens the media
// stream, sends a 20 ms mu-law frame every 20 ms, and echoes marks once the audio would have played.
// Every 8 s of caller audio the fake STT ends a turn; the employee answers in two sentences.
//
// Needs the local database (never production). Usage, from apps/api:
//   pnpm load:voice -- --steps 25,50,100,200 --hold 60 --ramp 10 --llm-ms 500 [--record]
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { parseArgs } from "node:util";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { defaultEmployeeConfig, type EmployeeDetail, type Workspace } from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import { twilioProvider, twilioSignature, type TelephonyProvider } from "@workforce/telephony";
import type { TTSProvider } from "@workforce/tts";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://voice-load.example.test";
const TOKEN = "load-test-auth-token";
const NUMBER = "+15550003333"; // used only by this script
const FRAME = 160; // 20 ms of 8 kHz mu-law
const TURN_BYTES = 8 * 8000; // the caller ends a turn every 8 s of audio
const BYTES_PER_CHAR = 530; // speech at ~15 characters a second

type Inbound = { port: number; calls: number; holdSec: number; rampSec: number; prefix: string };
type CallerStats = { started: number; connected: number; refused: number; dropped: number; greetingMs: number[]; replies: number };

const pct = (values: number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
};

// ---- Callers (child process) ----

async function runCallers({ port, calls, holdSec, rampSec, prefix }: Inbound): Promise<CallerStats> {
  const stats: CallerStats = { started: 0, connected: 0, refused: 0, dropped: 0, greetingMs: [], replies: 0 };
  const frame = JSON.stringify({ event: "media", streamSid: "MZ", media: { track: "inbound", payload: Buffer.alloc(FRAME, 0xff).toString("base64") } });
  const open = new Set<WebSocket>();
  const ending = new Set<WebSocket>();
  // One ticker for every call, like a carrier's 20 ms media clock.
  const ticker = setInterval(() => {
    for (const s of open) if (s.readyState === WebSocket.OPEN) s.send(frame);
  }, 20);

  async function oneCall(i: number) {
    stats.started++;
    const callSid = `${prefix}-${i}`;
    const path = "/voice/twilio/inbound";
    const params = { CallSid: callSid, From: `+1555100${String(i).padStart(4, "0")}`, To: NUMBER, CallStatus: "ringing", AccountSid: "ACload" };
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, PUBLIC + path, params) },
      body: new URLSearchParams(params),
    }).catch(() => null);
    const twiml = res?.ok ? await res.text() : "";
    const callId = /name="callId" value="([^"]+)"/.exec(twiml)?.[1];
    const token = /name="token" value="([^"]+)"/.exec(twiml)?.[1];
    if (!callId || !token) return void stats.refused++;

    const socket = new WebSocket(`ws://127.0.0.1:${port}/voice/twilio/stream`);
    const startedAt = Date.now();
    let greeted = false;
    let unplayed = 0; // bytes received since the last mark: how long that audio takes to play
    let speaking = false;
    socket.addEventListener("open", () => {
      stats.connected++;
      socket.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
      socket.send(
        JSON.stringify({
          event: "start",
          streamSid: "MZ",
          start: { accountSid: "ACload", streamSid: "MZ", callSid, tracks: ["inbound"], mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 }, customParameters: { callId, token } },
        }),
      );
      open.add(socket);
    });
    socket.addEventListener("message", (e) => {
      const m = JSON.parse(String(e.data)) as { event: string; media?: { payload: string }; mark?: { name: string } };
      if (m.event === "media" && m.media) {
        if (!greeted) {
          greeted = true;
          stats.greetingMs.push(Date.now() - startedAt);
        } else if (!speaking) stats.replies++;
        speaking = true;
        unplayed += Buffer.byteLength(m.media.payload, "base64");
      } else if (m.event === "mark" && m.mark) {
        const name = m.mark.name;
        const playMs = unplayed / 8;
        unplayed = 0;
        setTimeout(() => {
          speaking = false;
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: "mark", streamSid: "MZ", mark: { name } }));
        }, playMs);
      } else if (m.event === "clear") unplayed = 0;
    });
    socket.addEventListener("close", () => {
      open.delete(socket);
      if (!ending.has(socket)) stats.dropped++;
    });
  }

  const all: Promise<void>[] = [];
  for (let i = 0; i < calls; i++) {
    all.push(oneCall(i));
    await sleep((rampSec * 1000) / calls);
  }
  await Promise.all(all);
  await sleep(holdSec * 1000);
  clearInterval(ticker);
  for (const s of open) {
    ending.add(s);
    s.send(JSON.stringify({ event: "stop", streamSid: "MZ", stop: { accountSid: "ACload" } }));
    s.close();
  }
  await sleep(500);
  return stats;
}

if (process.argv[2] === "callers") {
  process.once("message", async (input: Inbound) => {
    process.send!(await runCallers(input), () => process.exit(0));
  });
} else await main();

// ---- Server (this process) ----

async function main() {
  // Hundreds of calls' rows and turns: never against production.
  const dbHost = new URL(process.env.DATABASE_URL ?? "postgres://none").hostname;
  assert.ok(!dbHost.endsWith("neon.tech"), `DATABASE_URL points at ${dbHost} (Neon, production): use the local database`);
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm passes its "--" through
    options: {
      steps: { type: "string", default: "25,50,100,200" },
      hold: { type: "string", default: "60" },
      ramp: { type: "string", default: "10" },
      "llm-ms": { type: "string", default: "500" },
      record: { type: "boolean", default: false },
    },
  });
  const steps = values.steps.split(",").map(Number);
  const holdSec = Number(values.hold);
  const rampSec = Number(values.ramp);
  const llmMs = Number(values["llm-ms"]);
  assert.ok(steps.every((n) => n > 0) && holdSec > 0 && rampSec >= 0 && llmMs >= 0, "bad arguments");

  // Turn tags ("t<stream>.<n>") carry the moment a turn ended through the model to TTS.
  const turnAt = new Map<string, number>();
  let toModel: number[] = [];
  let toSpeech: number[] = [];
  let streams = 0;

  const model: AIProvider = {
    name: "fake",
    model: "fake-1",
    async *stream(req) {
      if (req.system.startsWith(EXTRACTION_PROMPT)) {
        yield { type: "text", text: '{"memories":[]}' };
        yield { type: "done", inputTokens: 1, outputTokens: 1 };
        return;
      }
      const last = req.messages.at(-1);
      const tag = /\bt\d+\.\d+\b/.exec(JSON.stringify(last ?? ""))?.[0];
      const at = tag ? turnAt.get(tag) : undefined;
      if (at) toModel.push(Date.now() - at);
      await sleep(llmMs);
      yield { type: "text", text: `Sure, I can help with that ${tag ?? ""}. ` };
      await sleep(50);
      yield { type: "text", text: "Is there anything else you need today?" };
      yield { type: "done", inputTokens: 200, outputTokens: 20 };
    },
  };
  const stt: STTProvider = {
    name: "fake-stt",
    open({ onEvent }) {
      const id = ++streams;
      let bytes = 0;
      let n = 0;
      return {
        send(audio) {
          bytes += audio.length;
          if (bytes < TURN_BYTES) return;
          bytes = 0;
          const tag = `t${id}.${++n}`;
          turnAt.set(tag, Date.now());
          onEvent({ type: "turn", text: `I would like to know about my order ${tag}.` });
        },
        close() {},
      };
    },
  };
  const tts: TTSProvider = {
    name: "fake-tts",
    synthesize(text, { signal }) {
      const tag = /\bt\d+\.\d+\b/.exec(text)?.[0];
      const at = tag ? turnAt.get(tag) : undefined;
      if (tag && at) {
        toSpeech.push(Date.now() - at);
        turnAt.delete(tag);
      }
      return (async function* () {
        await sleep(150); // first byte
        let left = text.length * BYTES_PER_CHAR;
        while (left > 0 && !signal.aborted) {
          yield Buffer.alloc(Math.min(3200, left), 0xff);
          left -= 3200;
          await sleep(20);
        }
      })();
    },
  };
  const telephony: TelephonyProvider = {
    ...twilioProvider({ accountSid: "ACload", authToken: TOKEN }),
    placeCall: async () => ({ providerCallId: "unused" }),
    endCall: async () => {},
    transferCall: async () => {},
    configureNumber: async () => ({ providerNumberId: "PNload" }),
  };

  // A run stopped before its cleanup leaves its organization holding the number.
  await prisma.organization.deleteMany({ where: { id: { startsWith: "org_test_" }, phoneNumbers: { some: { number: NUMBER } } } });
  const org = newOrg();
  const app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    logger: false,
    voice: { telephony: [telephony], stt, tts, publicUrl: PUBLIC, secret: TOKEN, limits: { idleMs: 60_000, maxCallMs: 3_600_000 } },
  });
  const ok = async (res: { statusCode: number; payload: string }, status: number) => assert.equal(res.statusCode, status, res.payload);
  try {
    await app.ready();
    const ws = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]!.id;
    const created = await app.inject({
      method: "POST",
      url: `/workspaces/${ws}/employees`,
      headers: adminOf(org),
      payload: { ...defaultEmployeeConfig("UTC"), name: "Load", role: "Support agent" },
    });
    await ok(created, 201);
    const employee = created.json<EmployeeDetail>().id;
    await ok(await app.inject({ method: "POST", url: `/workspaces/${ws}/employees/${employee}/publish`, headers: adminOf(org), payload: { version: 1 } }), 200);
    await ok(await app.inject({ method: "POST", url: `/workspaces/${ws}/phone-numbers`, headers: adminOf(org), payload: { number: NUMBER, employeeId: employee } }), 201);
    if (values.record) await prisma.aiEmployee.update({ where: { id: employee }, data: { recordCalls: true } });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as { port: number }).port;

    console.log(`Voice load test: hold ${holdSec}s, ramp ${rampSec}s, fake LLM ${llmMs} ms, recording ${values.record ? "on" : "off"}\n`);
    const rows: Record<string, string | number>[] = [];
    for (const [s, calls] of steps.entries()) {
      toModel = [];
      toSpeech = [];
      const child = fork(new URL(import.meta.url), ["callers"], { execArgv: process.execArgv });
      const result = new Promise<CallerStats>((resolve, reject) => {
        child.once("message", (m) => resolve(m as CallerStats));
        child.once("exit", (code) => reject(new Error(`callers exited with ${code}`)));
      });
      child.send({ port, calls, holdSec, rampSec, prefix: `CAload${s}-${Date.now()}` } satisfies Inbound);

      // Measure only while every call is up: after the ramp, until the hold ends.
      await sleep(rampSec * 1000 + 2000);
      const loop = monitorEventLoopDelay({ resolution: 10 });
      loop.enable();
      const cpu = process.cpuUsage();
      const t0 = performance.now();
      let rssMax = 0;
      let heapMax = 0;
      const sampler = setInterval(() => {
        const m = process.memoryUsage();
        rssMax = Math.max(rssMax, m.rss);
        heapMax = Math.max(heapMax, m.heapUsed);
      }, 1000);
      await sleep(Math.max(1000, (holdSec - 2) * 1000));
      clearInterval(sampler);
      loop.disable();
      const used = process.cpuUsage(cpu);
      const cpuPct = ((used.user + used.system) / 1000 / (performance.now() - t0)) * 100;

      const callers = await result;
      // Wait for the sessions to record their end before the next step.
      for (let i = 0; i < 60; i++) {
        const live = await prisma.call.count({ where: { organizationId: org, status: { in: ["RINGING", "IN_PROGRESS"] } } });
        if (live === 0) break;
        await sleep(500);
      }
      const ms = (ns: number) => Math.round(ns / 1e6);
      const loopP99 = ms(loop.percentile(99));
      const speechP95 = toSpeech.length ? pct(toSpeech, 95) - llmMs : 0; // no turns in a hold under ~10 s
      rows.push({
        calls,
        connected: callers.connected,
        refused: callers.refused,
        dropped: callers.dropped,
        "greeting p95 ms": pct(callers.greetingMs, 95),
        "turn->model p95 ms": toModel.length ? pct(toModel, 95) : "n/a",
        "turn->speech p95 ms (excl. LLM)": toSpeech.length ? speechP95 : "n/a",
        "loop p50/p99/max ms": `${ms(loop.percentile(50))}/${loopP99}/${ms(loop.max)}`,
        "cpu %": Math.round(cpuPct),
        "rss MB": Math.round(rssMax / 2 ** 20),
        "heap MB": Math.round(heapMax / 2 ** 20),
        verdict: callers.refused + callers.dropped === 0 && loopP99 < 50 && speechP95 < 500 ? "OK" : "OVER",
      });
      console.table(rows.slice(-1));
    }
    console.log("\nAll steps:");
    console.table(rows);
    console.log("OK = no refused or dropped calls, event-loop p99 < 50 ms, our part of reply latency p95 < 500 ms.");
    console.log("cpu % is of one core; Node runs this work on one thread, so ~100% is the ceiling.");
  } finally {
    await app.close();
    await sleep(500);
    await deleteOrgs(org);
    await prisma.$disconnect();
  }
}
