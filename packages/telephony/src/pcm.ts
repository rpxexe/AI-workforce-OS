// G.711 mu-law and 16-bit PCM conversions, shared by the providers that carry PCM (Exotel 8 kHz, Vonage 16 kHz).

/** G.711 mu-law byte to a 16-bit sample. */
export function muLawToPcm(u: number) {
  const x = ~u & 0xff;
  const t = (((x & 0x0f) << 3) + 0x84) << ((x & 0x70) >> 4);
  return x & 0x80 ? 0x84 - t : t - 0x84;
}

/** A 16-bit sample to a G.711 mu-law byte. */
export function pcmToMuLaw(sample: number) {
  let s = Math.max(-32768, Math.min(32767, sample));
  const sign = s < 0 ? 0x80 : 0;
  if (sign) s = -s;
  s = Math.min(s, 32635) + 0x84;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; exponent--, mask >>= 1);
  return ~(sign | (exponent << 4) | ((s >> (exponent + 3)) & 0x0f)) & 0xff;
}

/** mu-law bytes to little-endian 16-bit PCM at the same rate. */
export const toPcm = (ulaw: Buffer) => {
  const out = Buffer.alloc(ulaw.length * 2);
  for (let i = 0; i < ulaw.length; i++) out.writeInt16LE(muLawToPcm(ulaw[i]!), i * 2);
  return out;
};

/** Little-endian 16-bit PCM to mu-law bytes at the same rate. */
export const fromPcm = (pcm: Buffer) => {
  const out = Buffer.alloc(pcm.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = pcmToMuLaw(pcm.readInt16LE(i * 2));
  return out;
};

/** 8 kHz PCM to 16 kHz by linear interpolation; `prev` is the last sample of the chunk before, so chunk boundaries have no step. */
export function upsample(pcm8: Buffer, prev = 0) {
  const n = pcm8.length >> 1;
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const b = pcm8.readInt16LE(i * 2);
    const a = i > 0 ? pcm8.readInt16LE((i - 1) * 2) : prev;
    out.writeInt16LE((a + b) >> 1, i * 4);
    out.writeInt16LE(b, i * 4 + 2);
  }
  return out;
}

/** 16 kHz PCM to 8 kHz, averaging each pair of samples. */
export function downsample(pcm16: Buffer) {
  const n = pcm16.length >> 2;
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) out.writeInt16LE((pcm16.readInt16LE(i * 4) + pcm16.readInt16LE(i * 4 + 2)) >> 1, i * 2);
  return out;
}
