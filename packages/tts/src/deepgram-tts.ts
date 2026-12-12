import { kindOfStatus, ProviderError } from "@workforce/shared";
import type { TTSProvider } from "./types.ts";

/** Deepgram's per-request limit (Aura and Aura-2); longer text is refused with 413. */
const MAX_CHARS = 2000;

/**
 * Deepgram Aura over HTTP, streamed as raw 8 kHz mu-law (docs read 2026-12-11). `voice` is the whole model id,
 * e.g. aura-2-thalia-en: Deepgram names a voice and its language together.
 */
export function deepgramTTSProvider({
  apiKey,
  voice = "aura-2-thalia-en",
  fetch: fetchImpl = fetch,
  api = "https://api.deepgram.com",
}: {
  apiKey: string;
  voice?: string;
  fetch?: typeof fetch;
  api?: string;
}): TTSProvider {
  return {
    name: "deepgram",
    voice,
    synthesize(text, { signal }) {
      // container=none: a WAV header would otherwise be played as a click at the start of every sentence.
      const query = new URLSearchParams({ model: voice, encoding: "mulaw", sample_rate: "8000", container: "none" });
      const response = fetchImpl(`${api}/v1/speak?${query}`, {
        method: "POST",
        headers: { authorization: `Token ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ text: text.slice(0, MAX_CHARS) }),
        signal,
      });
      response.catch(() => {}); // reported when read
      return (async function* () {
        const res = await response.catch((err: unknown) => {
          throw signal.aborted ? err : new ProviderError("unavailable", "Deepgram could not be reached", err);
        });
        if (!res.ok || !res.body) {
          const detail = await res.text().catch(() => "");
          throw new ProviderError(kindOfStatus(res.status), `Deepgram answered ${res.status}: ${detail.slice(0, 300)}`);
        }
        for await (const chunk of res.body) yield Buffer.from(chunk);
      })();
    },
  };
}
