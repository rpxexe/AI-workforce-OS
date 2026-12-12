// A recording's waveform: the loudest sample of each slice, across channels, scaled so the loudest bar is full height.

/** `bars` heights from 0 to 1. */
export function peaksOf(channels: Float32Array[], bars: number): number[] {
  const length = channels[0]?.length ?? 0;
  if (length === 0 || bars <= 0) return [];
  const size = Math.max(1, Math.floor(length / bars));
  const peaks = Array.from({ length: Math.min(bars, length) }, (_, i) => {
    let peak = 0;
    for (const data of channels) for (let j = i * size; j < Math.min(length, (i + 1) * size); j++) peak = Math.max(peak, Math.abs(data[j]!));
    return peak;
  });
  const top = Math.max(...peaks);
  return top > 0 ? peaks.map((p) => p / top) : peaks;
}
