// Call recordings: both sides of a call mixed on one timeline, from the audio the session already handles. Works the same
// for every phone provider, since all of them stream 8 kHz mu-law both ways.
//
// The caller's audio arrives in real time without gaps, so its sample count is the call's clock. The employee's audio is
// sent faster than real time and queued by the provider, so each chunk is placed where it will play: right after the
// previous one, or now if nothing is queued. Barge-in drops what was queued but not yet played, so the recording drops it too.
import { prisma } from "@workforce/database";
import { muLawToPcm, pcmToMuLaw } from "@workforce/telephony";
import type { ObjectStorage } from "@workforce/providers";

export const SAMPLE_RATE = 8000;

export class CallRecorder {
  private callerChunks: Buffer[] = [];
  /** Samples of caller audio so far: where "now" is on the call's timeline. */
  private now = 0;
  private employee: { at: number; audio: Buffer }[] = [];
  /** Where the employee's next chunk starts playing. */
  private playhead = 0;
  private readonly maxSamples: number;

  /** `maxMs`: audio past this point is not kept (the call's time limit), so memory stays bounded. */
  constructor(maxMs: number) {
    this.maxSamples = Math.ceil((maxMs / 1000) * SAMPLE_RATE);
  }

  caller(audio: Buffer) {
    if (this.now >= this.maxSamples) return;
    this.callerChunks.push(audio);
    this.now += audio.length;
  }

  employeeAudio(audio: Buffer) {
    const at = Math.max(this.playhead, this.now);
    if (at >= this.maxSamples) return;
    this.employee.push({ at, audio });
    this.playhead = at + audio.length;
  }

  /** Barge-in: audio queued after now was never heard. */
  cut() {
    this.employee = this.employee
      .filter((c) => c.at < this.now)
      .map((c) => (c.at + c.audio.length > this.now ? { at: c.at, audio: c.audio.subarray(0, this.now - c.at) } : c));
    this.playhead = this.now;
  }

  get durationMs() {
    return Math.round((this.length() / SAMPLE_RATE) * 1000);
  }

  private length() {
    // The playhead is past every employee chunk (it only moves forward, and a cut sets it to now).
    return Math.min(this.maxSamples, Math.max(this.now, this.playhead));
  }

  /** Both sides mixed, as mu-law. Empty when nothing was heard or said. */
  mix(): Buffer {
    const length = this.length();
    const pcm = new Int32Array(length);
    let offset = 0;
    for (const chunk of this.callerChunks) {
      for (let i = 0; i < chunk.length && offset + i < length; i++) pcm[offset + i]! += muLawToPcm(chunk[i]!);
      offset += chunk.length;
    }
    for (const { at, audio } of this.employee)
      for (let i = 0; i < audio.length && at + i < length; i++) pcm[at + i]! += muLawToPcm(audio[i]!);
    const out = Buffer.alloc(length);
    for (let i = 0; i < length; i++) out[i] = pcmToMuLaw(Math.max(-32768, Math.min(32767, pcm[i]!)));
    return out;
  }
}

/** Mu-law audio as a 16-bit PCM WAV file: plays in every browser (mu-law WAV does not). */
export function wavFromMuLaw(muLaw: Buffer): Buffer {
  const data = muLaw.length * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16); // fmt chunk size
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28); // bytes per second
  wav.writeUInt16LE(2, 32); // bytes per frame
  wav.writeUInt16LE(16, 34); // bits per sample
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(data, 40);
  for (let i = 0; i < muLaw.length; i++) wav.writeInt16LE(muLawToPcm(muLaw[i]!), 44 + i * 2);
  return wav;
}

/** `contentType` defaults to our own mu-law; a delegated provider's file keeps its own format. */
export type RecordingInput = { organizationId: string; workspaceId: string; callId: string; audio: Buffer; durationMs: number; contentType?: string; channels?: number };

const EXTENSIONS: Record<string, string> = { "audio/basic": "ulaw", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/flac": "flac" };
export const extensionOf = (contentType: string) => EXTENSIONS[contentType] ?? "audio";
export type StorageFor = (organizationId: string) => Promise<{ connectionId: string; storage: ObjectStorage } | null>;

/** Stores a call's recording: in the organization's storage when it has one, else in the database. */
export async function saveRecording(storageFor: StorageFor, { organizationId, workspaceId, callId, audio, durationMs, contentType = "audio/basic", channels = 1 }: RecordingInput) {
  const target = await storageFor(organizationId);
  let stored: { storageConnectionId: string; storageKey: string } | null = null;
  if (target) {
    const key = `recordings/${workspaceId}/${callId}.${extensionOf(contentType)}`;
    await target.storage.put(key, audio, contentType);
    stored = { storageConnectionId: target.connectionId, storageKey: key };
  }
  const data = { organizationId, workspaceId, durationMs, contentType, channels, sizeBytes: audio.length, content: stored ? null : new Uint8Array(audio), ...stored };
  await prisma.callRecording.upsert({ where: { callId }, create: { callId, ...data }, update: data });
}
