// Ambient sound on calls: a quiet background loop under everything the employee says, so the line never goes dead.
// The built-in sounds are generated here (no audio files to license); "custom" is an uploaded WAV loop per employee.
import { muLawToPcm, pcmToMuLaw } from "@workforce/telephony";
import { wavData, wavFileToMulaw } from "@workforce/tts";
import { SAMPLE_RATE } from "./recording.ts";

/** 20 ms of call audio. */
const FRAME = 160;
const FRAME_MS = 20;
/** After the event loop stalls, at most this many late frames are sent at once (200 ms); the rest are skipped. */
const MAX_CATCH_UP = 10;
export const AMBIENT_MAX_SECONDS = 60;

export class AmbientError extends Error {}

/** Deterministic noise in [-1, 1) (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Brown-ish noise (leaky-integrated white noise): a soft rumble, about -22 dBFS. */
function roomPcm(samples: number, noise: () => number) {
  const pcm = new Float64Array(samples);
  let level = 0;
  for (let i = 0; i < samples; i++) {
    level = 0.97 * level + noise();
    pcm[i] = level * 1000;
  }
  return pcm;
}

const encode = (pcm: ArrayLike<number>) => Buffer.from(Array.from(pcm, (s) => pcmToMuLaw(Math.round(Math.max(-32768, Math.min(32767, s))))));

/** A quiet room, as mu-law. Deterministic for a seed. */
export function roomTone(seconds: number, seed = 1): Buffer {
  return encode(roomPcm(Math.round(seconds * SAMPLE_RATE), random(seed)));
}

/** The room plus faint keyboard-like clicks: bursts of 5–20 ms, 0.5–3 s apart. Deterministic for a seed. */
export function officeTone(seconds: number, seed = 1): Buffer {
  const noise = random(seed);
  const pcm = roomPcm(Math.round(seconds * SAMPLE_RATE), noise);
  const pick = (min: number, max: number) => min + ((noise() + 1) / 2) * (max - min);
  for (let at = Math.round(pick(0.5, 3) * SAMPLE_RATE); at < pcm.length; at += Math.round(pick(0.5, 3) * SAMPLE_RATE)) {
    const length = Math.round(pick(0.005, 0.02) * SAMPLE_RATE);
    const loudness = pick(2000, 5000);
    for (let i = 0; i < length && at + i < pcm.length; i++) pcm[at + i]! += noise() * loudness * Math.exp((-5 * i) / length);
  }
  return encode(pcm);
}

/** Sums of sine waves (Hz) at `amplitude` each, for `seconds`. */
const tones = (freqs: number[], seconds: number, amplitude: number) =>
  Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => freqs.reduce((sum, f) => sum + amplitude * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE), 0));
const silence = (seconds: number) => new Array<number>(Math.round(seconds * SAMPLE_RATE)).fill(0);

/** The ring a caller hears before the employee answers: 400 + 450 Hz, 0.4 s on, 0.2 off, 0.4 on, 2 off (India and UK). */
export function ringTone(seconds: number): Buffer {
  const cycle = [...tones([400, 450], 0.4, 3000), ...silence(0.2), ...tones([400, 450], 0.4, 3000), ...silence(2)];
  const samples = Math.round(seconds * SAMPLE_RATE);
  return encode(Array.from({ length: samples }, (_, i) => cycle[i % cycle.length]!));
}

const DTMF_ROWS: Record<string, number> = { "1": 697, "2": 697, "3": 697, A: 697, "4": 770, "5": 770, "6": 770, B: 770, "7": 852, "8": 852, "9": 852, C: 852, "*": 941, "0": 941, "#": 941, D: 941 };
const DTMF_COLUMNS: Record<string, number> = { "1": 1209, "4": 1209, "7": 1209, "*": 1209, "2": 1336, "5": 1336, "8": 1336, "0": 1336, "3": 1477, "6": 1477, "9": 1477, "#": 1477, A: 1633, B: 1633, C: 1633, D: 1633 };
export const DTMF_DIGITS = /^[0-9*#A-D]+$/;

/** In-band touch tones for `digits` (0-9, *, #, A-D): 150 ms each, 100 ms apart. Works on any phone line, no provider API. */
export function dtmfTones(digits: string): Buffer {
  return encode(digits.split("").flatMap((d) => [...tones([DTMF_ROWS[d]!, DTMF_COLUMNS[d]!], 0.15, 6000), ...silence(0.1)]));
}

/**
 * The caller's background noise: the level (dBFS) of the quietest tenth of 20 ms frames, which are the pauses between
 * words. Kept as a histogram, so a long call costs no memory.
 */
export class NoiseMeter {
  private readonly bins = new Uint32Array(91); // -90..0 dBFS
  private frames = 0;
  private pending: number[] = [];

  add(audio: Buffer) {
    for (const b of audio) {
      this.pending.push(muLawToPcm(b));
      if (this.pending.length < FRAME) continue;
      const db = Math.round(dbfs(this.pending));
      this.pending = [];
      this.bins[db + 90]!++;
      this.frames++;
    }
  }

  /** null until a second of audio was heard. */
  level(): number | null {
    if (this.frames < 50) return null;
    let seen = 0;
    for (let i = 0; i < this.bins.length; i++) if ((seen += this.bins[i]!) >= this.frames / 10) return i - 90;
    return 0;
  }
}

const NOT_PCM16 = "Upload a 16-bit PCM WAV file";

/** An uploaded loop: a 16-bit PCM WAV (mono or stereo, 8 to 48 kHz) as 8 kHz mono mu-law, at most 60 s. */
export function loopFromWav(wav: Buffer): Buffer {
  let format;
  let data;
  try {
    ({ format, data } = wavData(wav));
  } catch {
    throw new AmbientError(NOT_PCM16);
  }
  const { rate, channels, bits } = format;
  if (format.format !== 1 || bits !== 16) throw new AmbientError(NOT_PCM16);
  if (channels < 1 || channels > 2) throw new AmbientError("Upload a mono or stereo WAV file");
  if (rate < 8000 || rate > 48000) throw new AmbientError("Upload a WAV file sampled at 8 to 48 kHz");
  // Checked from the header, before converting: the conversion's size follows from it.
  const seconds = data.length / (rate * channels * 2);
  if (seconds > AMBIENT_MAX_SECONDS) throw new AmbientError(`The sound can be at most ${AMBIENT_MAX_SECONDS} seconds long`);
  const loop = wavFileToMulaw(wav);
  if (loop.length === 0) throw new AmbientError("The WAV file has no sound");
  return loop;
}

type Out = { audio(b: Buffer): void; mark(n: string): void; clear(): void };

/**
 * Sends call audio at real-time pace, one 20 ms frame at a time, with the ambient loop mixed in at `volume` (0..100).
 * Speech and marks keep their order; a mark goes out once the speech before it was sent. With nothing to say the
 * ambient keeps playing.
 */
export class PacedMixer {
  private readonly out: Out;
  /** The loop as 16-bit samples, already at its volume. */
  private readonly ambient: Int16Array;
  private position = 0;
  /** Speech chunks and mark names, in order. */
  private queue: (Buffer | string)[] = [];
  private readonly started = Date.now();
  private sent = 0;
  private readonly timer: NodeJS.Timeout;

  constructor(out: Out, loop: Buffer, volume: number) {
    this.out = out;
    const gain = Math.max(0, Math.min(100, volume)) / 100;
    this.ambient = Int16Array.from(loop.length ? loop : [0xff], (b) => Math.round(muLawToPcm(b) * gain));
    this.timer = setInterval(() => this.tick(), FRAME_MS);
  }

  audio(chunk: Buffer) {
    if (chunk.length) this.queue.push(chunk);
  }

  mark(name: string) {
    this.queue.push(name);
  }

  /** Barge-in: speech not yet sent, and its marks, are dropped; the ambient goes on. */
  clear() {
    this.queue = [];
    this.out.clear();
  }

  stop() {
    clearInterval(this.timer);
    this.queue = [];
  }

  // Paced by the clock, not by counting ticks: timers drift late, and the phone must get 50 frames a second.
  private tick() {
    const due = Math.floor((Date.now() - this.started) / FRAME_MS);
    if (due - this.sent > MAX_CATCH_UP) this.sent = due - MAX_CATCH_UP;
    while (this.sent < due) {
      this.sent++;
      this.frame();
    }
  }

  private frame() {
    const pcm = new Int32Array(FRAME);
    for (let i = 0; i < FRAME; i++) {
      pcm[i] = this.ambient[this.position]!;
      this.position = (this.position + 1) % this.ambient.length;
    }
    // Speech fills the frame up to the next mark; the rest of the frame is ambient only.
    let filled = 0;
    while (filled < FRAME && Buffer.isBuffer(this.queue[0])) {
      const head = this.queue[0];
      const take = Math.min(head.length, FRAME - filled);
      for (let i = 0; i < take; i++) pcm[filled + i]! += muLawToPcm(head[i]!);
      filled += take;
      if (take === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(take);
    }
    this.out.audio(encode(pcm));
    while (typeof this.queue[0] === "string") this.out.mark(this.queue.shift() as string);
  }
}

/** The level of PCM samples in dBFS, -90 to 0. */
function dbfs(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? Math.max(-90, Math.min(0, 20 * Math.log10(rms / 32768))) : -90;
}

/** A 20 ms frame this many dB above the background floor is speech; anything quieter is noise. */
const GATE_MARGIN_DB = 8;
/** Silence in mu-law. */
const MULAW_SILENCE = 0xff;

/**
 * Noise reduction: frames of the caller's audio (mu-law) no louder than the background floor plus GATE_MARGIN_DB become
 * silence, so speech recognition hears no hum, traffic or chatter between words. `floor` null (the first second): unchanged.
 */
export function gateNoise(audio: Buffer, floor: number | null): Buffer {
  if (floor === null) return audio;
  const out = Buffer.from(audio);
  for (let i = 0; i < out.length; i += FRAME) {
    const frame = out.subarray(i, i + FRAME);
    if (dbfs(Array.from(frame, muLawToPcm)) < floor + GATE_MARGIN_DB) frame.fill(MULAW_SILENCE);
  }
  return out;
}
