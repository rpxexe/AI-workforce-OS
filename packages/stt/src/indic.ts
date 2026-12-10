import { toPcm, upsample } from "@workforce/telephony";
import { isoOf, kindOfStatus, ProviderError } from "@workforce/shared";
import WebSocket from "ws";
import type { LookupFunction } from "node:net";
import type { STTEvent, STTProvider } from "./types.ts";

// The server closes with this code when it cannot decode the language: retrying will not help.
const UNSUPPORTED_LANGUAGE = 4400;
const RECONNECTS = 3;
// About two seconds of audio (16 kHz PCM16), kept while reconnecting so a blip does not lose words.
const MAX_BUFFERED_BYTES = 64_000;

// The server knows "hi", "en" and "hi-en" (Hinglish is decoded as Hindi); anything regional is cut to its language.
const languageOf = (language: string) => (language === "hi-en" ? language : isoOf(language));

/**
 * Self-hosted IndicConformer server (workers/indic-stt). The server cuts turns with its own VAD, so a `final` is a turn.
 * It has no custom-word support, so `keyterms` are ignored.
 */
export function indicProvider({
  baseUrl,
  apiKey,
  fetch: fetchImpl = fetch,
  WebSocketImpl = WebSocket,
  lookup,
  allowInsecure = false,
}: {
  baseUrl: string;
  apiKey?: string;
  fetch?: typeof fetch;
  WebSocketImpl?: typeof WebSocket;
  /** Resolver for the socket; the registry passes the public-address pinning one (DNS rebinding guard). */
  lookup?: LookupFunction;
  /** Tests only: allow ws:// (call audio is otherwise sent over TLS only). */
  allowInsecure?: boolean;
}): STTProvider {
  const base = baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  return {
    name: "indic_stt",
    open({ language, onEvent }) {
      if (!allowInsecure && !base.startsWith("https:")) throw new ProviderError("invalid", "Indic STT needs an https:// base URL");
      const url = `${base.replace(/^http/, "ws")}/v1/stream?${new URLSearchParams({ language: languageOf(language) })}`;
      let socket: WebSocket;
      let closed = false;
      let failures = 0;
      let buffered: Buffer[] = [];
      let prev = 0; // last 8 kHz sample, so the upsampled chunks join without a step
      let lastError: Error | undefined;

      const emit = (event: STTEvent) => {
        if (!closed) onEvent(event);
      };
      const connect = () => {
        socket = new WebSocketImpl(url, { headers, lookup } as ConstructorParameters<typeof WebSocket>[2]);
        socket.on("open", () => {
          failures = 0;
          for (const chunk of buffered) socket.send(chunk);
          buffered = [];
        });
        socket.on("message", (data, isBinary) => {
          if (isBinary) return;
          let m: { type?: string; text?: string };
          try {
            m = JSON.parse(data.toString());
          } catch {
            return;
          }
          const text = m.text?.trim();
          if (!text) return;
          if (m.type === "partial") emit({ type: "partial", text });
          else if (m.type === "final") emit({ type: "turn", text });
        });
        // Followed by "close", which decides what to do; kept so the final error says why.
        socket.on("error", (err) => (lastError = err));
        socket.on("close", (code) => {
          if (closed) return;
          // Refused for good: the language, the key, or a private address. Retrying only delays the message.
          const refused = code === UNSUPPORTED_LANGUAGE ? `IndicConformer does not support ${language}` : /private address|Unexpected server response: (401|403)/.test(lastError?.message ?? "") ? `Indic STT refused the connection: ${lastError?.message}` : "";
          if (refused) {
            closed = true;
            onEvent({ type: "error", error: new Error(refused, { cause: lastError }) });
            return;
          }
          if (++failures > RECONNECTS) {
            closed = true;
            onEvent({ type: "error", error: new Error(`Indic STT connection lost${lastError ? `: ${lastError.message}` : ""}`, { cause: lastError }) });
            return;
          }
          setTimeout(() => !closed && connect(), 250 * failures);
        });
      };
      connect();

      return {
        send(audio) {
          if (closed) return;
          const pcm8 = toPcm(audio);
          const pcm = upsample(pcm8, prev);
          if (pcm8.length) prev = pcm8.readInt16LE(pcm8.length - 2);
          if (socket.readyState === WebSocket.OPEN) socket.send(pcm);
          else {
            buffered.push(pcm);
            let size = buffered.reduce((n, b) => n + b.length, 0);
            while (size > MAX_BUFFERED_BYTES) size -= buffered.shift()?.length ?? 0;
          }
        },
        close() {
          if (closed) return;
          closed = true;
          socket.close();
        },
      };
    },

    async transcribe(audio, { mimeType, language, signal }) {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType }), "audio");
      form.append("language", languageOf(language));
      const res = await fetchImpl(`${base}/v1/transcribe`, { method: "POST", headers, body: form, signal: signal ?? AbortSignal.timeout(60_000) }).catch((err: unknown) => {
        if (signal?.aborted) throw err;
        throw new ProviderError((err as Error)?.name === "TimeoutError" ? "timeout" : "unavailable", "Indic STT could not be reached", err);
      });
      if (!res.ok) throw new ProviderError(kindOfStatus(res.status), `Indic STT answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
      return ((await res.json()) as { text?: string }).text?.trim() ?? "";
    },
  };
}
