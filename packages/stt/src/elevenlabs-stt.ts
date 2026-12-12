import WebSocket from "ws";
import { isMixedLanguage, isoOf } from "@workforce/shared";
import type { STTEvent, STTProvider } from "./types.ts";

// ElevenLabs Scribe. Realtime: wss://api.elevenlabs.io/v1/speech-to-text/realtime (AsyncAPI spec read 2026-12-11).
// Phone audio goes in as is (`ulaw_8000`); `commit_strategy=vad` makes ElevenLabs end a segment on silence.

type Message = { message_type?: string; text?: string; error?: string };

const RECONNECTS = 3;
// About two seconds of phone audio, kept while reconnecting so a blip does not lose words.
const MAX_BUFFERED_BYTES = 16_000;
/** Messages that end the session: the socket closes after them, and the close reports why. */
const ERRORS = new Set(["error", "auth_error", "quota_exceeded", "rate_limited", "resource_exhausted", "session_time_limit_exceeded", "input_error", "invalid_request", "transcriber_error", "unaccepted_terms"]);

// Hinglish switches language mid-sentence: let Scribe detect it instead of pinning one. Scribe takes ISO codes ("en", not "en-IN").
const languageOf = (language: string) => (isMixedLanguage(language) ? null : isoOf(language));

/**
 * ElevenLabs live transcription. Each committed segment (Scribe's silence detection) is one caller turn;
 * partial transcripts are passed on so the caller can talk over the employee.
 */
export function elevenLabsSTTProvider({
  apiKey,
  model = "scribe_v2_realtime",
  fileModel = "scribe_v2",
  url = "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
  fetch: fetchImpl = fetch,
}: {
  apiKey: string;
  /** Realtime model. */
  model?: string;
  /** Model for recorded files (voice notes). */
  fileModel?: string;
  url?: string;
  fetch?: typeof fetch;
}): STTProvider {
  return {
    name: "elevenlabs",
    open({ language, onEvent, keyterms, endpointingMs = 400, vadThreshold, minSpeechMs }) {
      const query = new URLSearchParams({
        model_id: model,
        audio_format: "ulaw_8000",
        commit_strategy: "vad",
        // A pause this long ends the caller's turn, like Deepgram's 400 ms endpointing plus margin for Scribe's VAD.
        vad_silence_threshold_secs: String((endpointingMs + 100) / 1000),
      });
      const lang = languageOf(language);
      if (lang) query.set("language_code", lang);
      if (vadThreshold) query.set("vad_threshold", String(vadThreshold));
      if (minSpeechMs) query.set("min_speech_duration_ms", String(minSpeechMs));
      let socket: WebSocket;
      let closed = false;
      let failures = 0;
      let buffered: Buffer[] = [];
      let lastError: Error | undefined;

      const emit = (event: STTEvent) => {
        if (!closed) onEvent(event);
      };
      const chunk = (audio: Buffer) => JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: audio.toString("base64"), commit: false, sample_rate: 8000 });

      const connect = () => {
        socket = new WebSocket(`${url}?${query}`, { headers: { "xi-api-key": apiKey } });
        socket.on("open", () => {
          failures = 0;
          // Keyterms go as a message: the spec documents its JSON, not how a list is written in the query.
          if (keyterms?.length) socket.send(JSON.stringify({ message_type: "update_keyterms", keyterms: keyterms.slice(0, 100) }));
          for (const b of buffered) socket.send(chunk(b));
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
          const text = m.text?.trim() ?? "";
          if (m.message_type === "partial_transcript") {
            if (text) emit({ type: "partial", text });
          } else if (m.message_type === "committed_transcript") {
            if (text) emit({ type: "turn", text });
          } else if (m.message_type && ERRORS.has(m.message_type)) {
            lastError = new Error(`${m.message_type}: ${m.error ?? "no details"}`);
            // Credentials and quota do not fix themselves: give up at once instead of reconnecting.
            if (m.message_type === "auth_error" || m.message_type === "quota_exceeded" || m.message_type === "unaccepted_terms") failures = RECONNECTS;
          }
        });
        socket.on("error", (err) => (lastError = err));
        socket.on("close", () => {
          if (closed) return;
          if (++failures > RECONNECTS) {
            closed = true;
            onEvent({ type: "error", error: new Error(`ElevenLabs connection lost${lastError ? `: ${lastError.message}` : ""}`, { cause: lastError }) });
            return;
          }
          setTimeout(() => !closed && connect(), 250 * failures);
        });
      };
      connect();

      return {
        send(audio) {
          if (closed) return;
          if (socket.readyState === WebSocket.OPEN) socket.send(chunk(audio));
          else {
            buffered.push(audio);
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

    async transcribe(audio, { mimeType, language, signal, keyterms }) {
      const form = new FormData();
      form.set("model_id", fileModel);
      form.set("file", new Blob([new Uint8Array(audio)], { type: mimeType }), "audio");
      const lang = languageOf(language);
      if (lang) form.set("language_code", lang);
      for (const term of keyterms ?? []) form.append("keyterms", term);
      const res = await fetchImpl("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: signal ?? AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { text?: string };
      return data.text?.trim() ?? "";
    },
  };
}
