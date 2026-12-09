// Speech-to-text comparison: the same recording through several providers, scored against a typed transcript.
import { z } from "zod";

/** Lower case (Latin), punctuation (including the Hindi danda) removed, split into words. Devanagari stays as written. */
export function normalizeForWer(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** (substitutions + deletions + insertions) / reference words. 0 when both are empty; 1 when only the reference is. */
export function wordErrorRate(reference: string, hypothesis: string): number {
  const r = normalizeForWer(reference);
  const h = normalizeForWer(hypothesis);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const row = [i];
    for (let j = 1; j <= h.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[h.length]! / r.length;
}

export const SPEECH_TEST_MAX_BYTES = 4 * 1024 * 1024;
export const SPEECH_TEST_MAX_SECONDS = 120;

export const speechTestSchema = z
  .object({
    callId: z.string().min(1).optional(),
    // 4 MB decoded is about 5.6 million base64 characters.
    audioBase64: z.string().min(1).max(5_600_000).optional(),
    mimeType: z.string().min(1).max(100).optional(),
    reference: z.string().max(10_000).optional(),
    /** Connection ids, or "platform" for the server's own speech recognition. */
    providers: z.array(z.string().min(1)).min(1).max(6),
    language: z.string().min(1).max(10),
  })
  .refine((v) => (v.callId === undefined) !== (v.audioBase64 === undefined), { message: "Give either a call or an audio file" });
export type SpeechTestRequest = z.infer<typeof speechTestSchema>;

export type SpeechTestResult = {
  provider: string;
  label: string;
  transcript: string | null;
  error: string | null;
  wer: number | null;
  latencyMs: number;
  costUsd: number | null;
};
