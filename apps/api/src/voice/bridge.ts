// Human bridge helpers: asking the organization's routing webhook who takes a call, and cutting a two-channel bridge
// recording into per-person speech segments to transcribe. No database here.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { e164 } from "@workforce/shared";
import { muLawToPcm } from "@workforce/telephony";
import { signWebhook } from "../public/webhooks.ts";

/** How long the caller may wait for the routing webhook before the fallback runs. */
export const ROUTING_TIMEOUT_MS = 2000;
/** The largest routing answer read; more is an error. */
const ROUTING_MAX_BYTES = 16 * 1024;

export type RoutingAnswer =
  | { outcome: "bridge"; to: string; salespersonId: string | null; metadata: Record<string, unknown> | null; latencyMs: number; status: number }
  | { outcome: "no_number" | "error" | "timeout"; latencyMs: number; status?: number };

/** Reads at most `max` bytes of a response body; null when it is longer. */
async function boundedText(res: Response, max: number) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * POSTs `body` to the routing webhook, signed like our outgoing webhooks (Standard Webhooks headers), and reads who to
 * bridge to. Never throws: anything but a 2xx JSON answer naming an E.164 `to` within the timeout is a fallback.
 */
export async function askRouting(o: { url: string; secret: string; fetch: typeof fetch; body: object; timeoutMs?: number }): Promise<RoutingAnswer> {
  const started = Date.now();
  const latencyMs = () => Date.now() - started;
  const payload = JSON.stringify(o.body);
  const id = `routing_${randomUUID()}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const timeout = AbortSignal.timeout(o.timeoutMs ?? ROUTING_TIMEOUT_MS);
  try {
    const res = await o.fetch(o.url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "AIWorkforce-Routing/1", "webhook-id": id, "webhook-timestamp": String(timestamp), "webhook-signature": signWebhook(o.secret, id, timestamp, payload) },
      body: payload,
      signal: timeout,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { outcome: "error", latencyMs: latencyMs(), status: res.status };
    }
    const text = await boundedText(res, ROUTING_MAX_BYTES);
    if (text === null) return { outcome: "error", latencyMs: latencyMs(), status: res.status };
    let answer: { to?: unknown; salespersonId?: unknown; metadata?: unknown };
    try {
      answer = JSON.parse(text) as typeof answer;
    } catch {
      return { outcome: "error", latencyMs: latencyMs(), status: res.status };
    }
    const to = e164.safeParse(answer?.to);
    if (!to.success) return { outcome: "no_number", latencyMs: latencyMs(), status: res.status };
    const metadata = answer.metadata && typeof answer.metadata === "object" && !Array.isArray(answer.metadata) && JSON.stringify(answer.metadata).length <= 4096 ? (answer.metadata as Record<string, unknown>) : null;
    const salespersonId = typeof answer.salespersonId === "string" && answer.salespersonId.trim() ? answer.salespersonId.trim().slice(0, 100) : null;
    return { outcome: "bridge", to: to.data, salespersonId, metadata, latencyMs: latencyMs(), status: res.status };
  } catch (err) {
    return { outcome: timeout.aborted || (err as Error).name === "TimeoutError" ? "timeout" : "error", latencyMs: latencyMs() };
  }
}

// ---- Recordings ----

/** The channels of a WAV file as 16-bit samples: PCM 16-bit, or 8-bit mu-law. null for anything else (MP3, other WAVs). */
export function splitWav(wav: Buffer): { sampleRate: number; channels: Int16Array[] } | null {
  if (wav.length < 12 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") return null;
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  let at = 12;
  while (at + 8 <= wav.length) {
    const id = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt " && body + 16 <= wav.length) {
      let format = wav.readUInt16LE(body);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
      if (format === 0xfffe && size >= 26 && body + 26 <= wav.length) format = wav.readUInt16LE(body + 24);
      fmt = { format, channels: wav.readUInt16LE(body + 2), sampleRate: wav.readUInt32LE(body + 4), bits: wav.readUInt16LE(body + 14) };
    } else if (id === "data" && fmt) {
      const end = Math.min(wav.length, body + size);
      const pcm16 = fmt.format === 1 && fmt.bits === 16;
      const ulaw = fmt.format === 7 && fmt.bits === 8;
      if ((!pcm16 && !ulaw) || fmt.channels < 1 || fmt.sampleRate <= 0) return null;
      const width = pcm16 ? 2 : 1;
      const frames = Math.floor((end - body) / (width * fmt.channels));
      const channels = Array.from({ length: fmt.channels }, () => new Int16Array(frames));
      for (let i = 0; i < frames; i++)
        for (let c = 0; c < fmt.channels; c++) {
          const p = body + (i * fmt.channels + c) * width;
          channels[c]![i] = pcm16 ? wav.readInt16LE(p) : muLawToPcm(wav[p]!);
        }
      return { sampleRate: fmt.sampleRate, channels };
    }
    at = body + size + (size % 2); // chunks are padded to an even size
  }
  return null;
}

const FRAME_MS = 20;
/** A 20 ms frame louder than this (RMS of 16-bit samples) is speech: well above a phone line's hiss. */
const SPEECH_RMS = 500;
/** Pauses shorter than this stay inside one segment. */
const JOIN_GAP_MS = 700;
const MIN_SEGMENT_MS = 200;
const MAX_SEGMENT_MS = 30_000;
const PAD_MS = 100;

/** Where someone speaks on one channel: loud frames, short pauses joined, each segment at most 30 s. */
export function speechSegments(samples: Int16Array, sampleRate: number): { startMs: number; endMs: number }[] {
  const frame = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
  const totalMs = Math.round((samples.length / sampleRate) * 1000);
  const runs: { startMs: number; endMs: number }[] = [];
  for (let i = 0; i * frame < samples.length; i++) {
    let sum = 0;
    const end = Math.min(samples.length, (i + 1) * frame);
    for (let j = i * frame; j < end; j++) sum += samples[j]! * samples[j]!;
    if (Math.sqrt(sum / (end - i * frame)) < SPEECH_RMS) continue;
    const startMs = i * FRAME_MS;
    const last = runs[runs.length - 1];
    if (last && startMs - last.endMs < JOIN_GAP_MS && startMs + FRAME_MS - last.startMs <= MAX_SEGMENT_MS) last.endMs = startMs + FRAME_MS;
    else runs.push({ startMs, endMs: startMs + FRAME_MS });
  }
  return runs
    .filter((r) => r.endMs - r.startMs >= MIN_SEGMENT_MS)
    .map((r) => ({ startMs: Math.max(0, r.startMs - PAD_MS), endMs: Math.min(totalMs, r.endMs + PAD_MS) }));
}

/** One channel as a mono 16-bit PCM WAV file, for speech-to-text. */
export function monoWav(samples: Int16Array, sampleRate: number): Buffer {
  const data = samples.length * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(data, 40);
  for (let i = 0; i < samples.length; i++) wav.writeInt16LE(samples[i]!, 44 + i * 2);
  return wav;
}

// ---- Signed recording links (call.completed carries one, so the owner's system can fetch the file) ----

/** How long a recording link in a webhook works: past the webhook's own retries (about 3 days). */
export const RECORDING_LINK_TTL_S = 7 * 24 * 3600;

export const recordingSignature = (secret: string, callId: string, exp: number) => createHmac("sha256", secret).update(`recording:${callId}:${exp}`).digest("hex");

export function recordingLinkValid(secret: string, callId: string, exp: number, sig: string, now = Date.now()) {
  if (!Number.isInteger(exp) || exp * 1000 < now) return false;
  const want = Buffer.from(recordingSignature(secret, callId, exp));
  const given = Buffer.from(sig);
  return want.length === given.length && timingSafeEqual(want, given);
}

export function recordingLink(publicUrl: string, secret: string, callId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + RECORDING_LINK_TTL_S;
  return `${publicUrl.replace(/\/+$/, "")}/voice/recordings/${encodeURIComponent(callId)}?exp=${exp}&sig=${recordingSignature(secret, callId, exp)}`;
}
