// Text-to-speech providers.
import { elevenLabsProvider } from "./elevenlabs.ts";

export * from "./types.ts";
export { elevenLabsProvider } from "./elevenlabs.ts";
export { elevenLabsVoices } from "./elevenlabs-voices.ts";
export { openAISpeechProvider } from "./openai-speech.ts";
export { googleTTSProvider } from "./google-tts.ts";
export { azureTTSProvider } from "./azure-tts.ts";
export { cartesiaProvider } from "./cartesia.ts";
export { deepgramTTSProvider } from "./deepgram-tts.ts";
export { playHTProvider } from "./playht.ts";
export { muLawEncode, stripWavHeader, wavData, wavFileToMulaw, wavToMulaw, type WavFormat } from "./wav.ts";

/** From `ELEVENLABS_API_KEY` (optional `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL`); null when not configured. */
export function ttsFromEnv(env: Record<string, string | undefined> = process.env) {
  if (!env.ELEVENLABS_API_KEY) return null;
  return elevenLabsProvider({
    apiKey: env.ELEVENLABS_API_KEY,
    voiceId: env.ELEVENLABS_VOICE_ID || undefined,
    model: env.ELEVENLABS_MODEL || undefined,
  });
}
