// Waveform helpers shared by the landing page's call demos (Insights, Use cases).

export const BARS = 96;

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Stand-in bar heights (0..1) until a recording is decoded; stable per id. */
export function seeded(id: string, count = BARS) {
  let s = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return Array.from({ length: count }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return 0.25 + 0.75 * (s / 2 ** 32);
  });
}

/** A recording's real loudness, one peak per bar (0..1). */
export async function peaksOf(buffer: ArrayBuffer, count = BARS) {
  const ctx = new AudioContext();
  try {
    const data = (await ctx.decodeAudioData(buffer)).getChannelData(0);
    const size = Math.max(1, Math.floor(data.length / count));
    const peaks = Array.from({ length: count }, (_, i) => {
      let max = 0;
      for (let j = i * size; j < Math.min((i + 1) * size, data.length); j++) max = Math.max(max, Math.abs(data[j]!));
      return max;
    });
    const top = Math.max(...peaks) || 1;
    return peaks.map((p) => 0.12 + 0.88 * (p / top));
  } finally {
    void ctx.close();
  }
}

/** Real bars for a recording at `src` once it loads; the seeded stand-in until then or when there is none. */
export async function loadPeaks(src: string, signal: AbortSignal, count = BARS) {
  const r = await fetch(src, { signal });
  if (!r.ok) throw new Error(`No recording at ${src}`);
  return peaksOf(await r.arrayBuffer(), count);
}
