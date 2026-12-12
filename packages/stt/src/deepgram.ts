import WebSocket from "ws";
import { isMixedLanguage } from "@workforce/shared";
import type { STTEvent, STTProvider } from "./types.ts";

// Hinglish callers switch language mid-sentence: Nova-3's "multi" follows Hindi and English together, and so does a
// caller who may speak any of several languages.
const listenFor = (language: string, languages: string[] = []) => (isMixedLanguage(language) || languages.length > 1 ? "multi" : language);

// Nova-3 takes `keyterm`; older models only know `keywords`.
const termsFor = (model: string, keyterms: string[] = []): [string, string][] => keyterms.map((t) => [model.startsWith("nova-3") ? "keyterm" : "keywords", t]);

type Message = {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: { alternatives?: { transcript?: string; confidence?: number; /** With language=multi: the languages heard, most first. */ languages?: string[] }[] };
  description?: string;
};

const RECONNECTS = 3;
// About two seconds of phone audio, kept while reconnecting so a blip does not lose words.
const MAX_BUFFERED_BYTES = 16_000;

/**
 * Deepgram live transcription. A turn ends when Deepgram's endpointing hears a pause
 * (`speech_final`), or, as a fallback for noisy lines, at `UtteranceEnd`.
 */
export function deepgramProvider({
  apiKey,
  model = "nova-3",
  url = "wss://api.deepgram.com/v1/listen",
  fetch: fetchImpl = fetch,
}: {
  apiKey: string;
  model?: string;
  url?: string;
  fetch?: typeof fetch;
}): STTProvider {
  return {
    name: "deepgram",
    open({ language, onEvent, keyterms, endpointingMs = 400, languages }) {
      const query = new URLSearchParams({
        model,
        language: listenFor(language, languages),
        encoding: "mulaw",
        sample_rate: "8000",
        channels: "1",
        interim_results: "true",
        // A pause this long ends the caller's turn. Shorter answers faster but cuts people off.
        endpointing: String(endpointingMs),
        // Deepgram's minimum is 1000 ms.
        utterance_end_ms: String(Math.max(1000, endpointingMs * 2)),
        smart_format: "true",
        punctuate: "true",
      });
      for (const [k, v] of termsFor(model, keyterms)) query.append(k, v);
      let socket: WebSocket;
      let closed = false;
      let failures = 0;
      let buffered: Buffer[] = [];
      let heard = ""; // final segments of the current turn
      let heardIn: string | undefined; // the language of the turn's last final segment, with language=multi
      let sure = { sum: 0, parts: 0 }; // confidence of the turn's final segments
      let lastSent = Date.now();
      let lastError: Error | undefined;

      const emit = (event: STTEvent) => {
        if (!closed) onEvent(event);
      };
      const endTurn = () => {
        const text = heard.trim();
        const detected = heardIn;
        const confidence = sure.parts > 0 ? sure.sum / sure.parts : undefined;
        heard = "";
        heardIn = undefined;
        sure = { sum: 0, parts: 0 };
        if (text) emit({ type: "turn", text, ...(detected && { language: detected }), ...(confidence !== undefined && { confidence }) });
      };

      const connect = () => {
        socket = new WebSocket(`${url}?${query}`, { headers: { authorization: `Token ${apiKey}` } });
        socket.on("open", () => {
          failures = 0;
          for (const chunk of buffered) socket.send(chunk);
          buffered = [];
        });
        socket.on("message", (data, isBinary) => {
          if (isBinary) return;
          let m: Message;
          try {
            m = JSON.parse(data.toString()) as Message;
          } catch {
            return;
          }
          if (m.type === "Results") {
            const best = m.channel?.alternatives?.[0];
            const text = best?.transcript?.trim() ?? "";
            if (!m.is_final) {
              if (text) emit({ type: "partial", text, ...(best?.confidence !== undefined && { confidence: best.confidence }) });
              return;
            }
            if (text) {
              heard += ` ${text}`;
              heardIn = best?.languages?.[0] ?? heardIn;
              if (best?.confidence !== undefined) sure = { sum: sure.sum + best.confidence, parts: sure.parts + 1 };
            }
            if (m.speech_final) endTurn();
          } else if (m.type === "UtteranceEnd") endTurn();
        });
        // Followed by "close", which decides what to do; kept so the final error says why (e.g. "Unexpected server response: 401").
        socket.on("error", (err) => (lastError = err));
        socket.on("close", () => {
          if (closed) return;
          if (++failures > RECONNECTS) {
            closed = true;
            onEvent({ type: "error", error: new Error(`Deepgram connection lost${lastError ? `: ${lastError.message}` : ""}`, { cause: lastError }) });
            return;
          }
          setTimeout(() => !closed && connect(), 250 * failures);
        });
      };
      connect();

      // Deepgram closes a connection that hears nothing for 10 seconds.
      const keepAlive = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN && Date.now() - lastSent > 4000) socket.send(JSON.stringify({ type: "KeepAlive" }));
      }, 2000);

      return {
        send(audio) {
          if (closed) return;
          lastSent = Date.now();
          if (socket.readyState === WebSocket.OPEN) socket.send(audio);
          else {
            buffered.push(audio);
            let size = buffered.reduce((n, b) => n + b.length, 0);
            while (size > MAX_BUFFERED_BYTES) size -= buffered.shift()?.length ?? 0;
          }
        },
        close() {
          if (closed) return;
          closed = true;
          clearInterval(keepAlive);
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "CloseStream" }));
          socket.close();
        },
      };
    },

    async transcribe(audio, { mimeType, language, signal, keyterms }) {
      const query = new URLSearchParams({ model, language: listenFor(language), smart_format: "true", punctuate: "true" });
      for (const [k, v] of termsFor(model, keyterms)) query.append(k, v);
      const res = await fetchImpl(`${url.replace(/^ws/, "http")}?${query}`, {
        method: "POST",
        headers: { authorization: `Token ${apiKey}`, "content-type": mimeType },
        body: new Uint8Array(audio),
        signal: signal ?? AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`Deepgram answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
      return data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
    },
  };
}
