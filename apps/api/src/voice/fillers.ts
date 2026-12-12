// Filler phrases ("One moment.") for replies that are slow to start: synthesized once per voice and language, kept in
// the process, and played only when the reply's first audio has not reached the phone after FILLER_AFTER_MS.
import type { TTSProvider, VoiceStyle } from "@workforce/tts";

export const FILLER_AFTER_MS = 700;
/** Clips kept per process: a few phrases for each voice and language in use. */
const MAX_CLIPS = 300;

type Phrases = Record<string, string[]>;

// shortcut: phrases exist in English, Hindi and Hinglish; other languages get no filler until they get their own
export const FILLER_PHRASES: Phrases = {
  en: ["One moment.", "Let me check.", "Sure, just a second."],
  hi: ["एक पल।", "मैं देखता हूँ।", "जी, एक सेकंड।"],
  "hi-en": ["Ek second.", "Main check karta hoon.", "Haan, ek minute."],
};
/**
 * Listening sounds, said while the caller talks for a long time. Real words only: speech models say made-up sounds
 * ("mm-hmm", "hmm") unreliably, and a clip is cached, so a bad take would repeat on every call.
 */
export const BACKCHANNEL_PHRASES: Phrases = {
  en: ["Okay.", "Right.", "I see."],
  hi: ["हाँ जी।", "अच्छा।", "जी।"],
  "hi-en": ["Haan ji.", "Achha.", "Okay."],
};

const clips = new Map<string, Promise<Buffer | null>>();

async function synthesize(tts: TTSProvider, text: string, language: string, style: VoiceStyle) {
  const chunks: Buffer[] = [];
  for await (const chunk of tts.synthesize(text, { language, signal: AbortSignal.timeout(10_000), ...style })) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** The clips of one call's voice and language (fillers, or listening sounds with BACKCHANNEL_PHRASES). */
export class Fillers {
  private readonly ready = new Map<string, Buffer>();
  private turn = 0;
  private readonly tts: TTSProvider;
  private readonly style: VoiceStyle;
  private readonly phrases: Phrases;

  constructor(tts: TTSProvider, style: VoiceStyle = {}, phrases = FILLER_PHRASES) {
    this.tts = tts;
    this.style = style;
    this.phrases = phrases;
  }

  private phrasesFor(language: string) {
    return this.phrases[language] ?? (language.startsWith("en") ? this.phrases.en : undefined);
  }

  /** Starts synthesizing the language's phrases (each once per process), so they are ready before a reply is late. */
  warm(language: string) {
    for (const text of this.phrasesFor(language) ?? []) {
      const key = `${this.tts.name}|${this.tts.voice ?? ""}|${this.style.speed ?? 1}|${this.style.expressiveness ?? ""}|${language}|${text}`;
      let clip = clips.get(key);
      if (!clip) {
        if (clips.size >= MAX_CLIPS) clips.delete(clips.keys().next().value!);
        clip = synthesize(this.tts, text, language, this.style).catch(() => {
          clips.delete(key); // tried again by the next call
          return null;
        });
        clips.set(key, clip);
      }
      void clip.then((audio) => audio?.length && this.ready.set(`${language}|${text}`, audio));
    }
  }

  /** A ready clip in the language, a different phrase each time; null when none is ready. */
  next(language: string): { text: string; audio: Buffer } | null {
    const phrases = (this.phrasesFor(language) ?? []).filter((text) => this.ready.has(`${language}|${text}`));
    if (phrases.length === 0) return null;
    const text = phrases[this.turn++ % phrases.length]!;
    return { text, audio: this.ready.get(`${language}|${text}`)! };
  }
}

/** Calls `play` after `delayMs` if the reply is still silent (`late()`); returns a cancel for when audio came first. */
export function whenLate(late: () => boolean, play: () => void, delayMs = FILLER_AFTER_MS) {
  const timer = setTimeout(() => {
    if (late()) play();
  }, delayMs);
  return () => clearTimeout(timer);
}
