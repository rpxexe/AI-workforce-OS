// Turns the employee's streamed reply into phone audio with as little delay as possible: text is
// cut into sentences as it arrives, each sentence is synthesized as soon as it is complete (in
// parallel with the one playing), and audio is forwarded in order. A mark after each sentence
// tells us when the caller has actually heard it.
import type { TTSProvider, VoiceStyle } from "@workforce/tts";

const INDIAN_UNITS: [number, string][] = [[1e7, "crore"], [1e5, "lakh"], [1e3, "thousand"]];
/** 150000 -> "1 lakh 50 thousand rupees": how amounts are said in India, which TTS cannot guess from "₹1,50,000". */
export const spokenRupees = (amount: number) => {
  let rest = Math.floor(amount);
  const parts: string[] = [];
  for (const [size, name] of INDIAN_UNITS)
    if (rest >= size) {
      parts.push(`${Math.floor(rest / size)} ${name}`);
      rest %= size;
    }
  if (rest > 0 || parts.length === 0) parts.push(String(rest));
  const paise = Math.round((amount - Math.floor(amount)) * 100);
  return `${parts.join(" ")} rupees${paise ? ` and ${paise} paise` : ""}`;
};

/** What a person would say: no markdown, links reduced to their text, rupee amounts in lakh/crore, phone numbers digit by digit. */
export const forSpeech = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(lakhs?|crores?)\b)?(?:\/-)?/gi, (_, n: string, unit?: string) =>
      unit ? `${n.replace(/,/g, "")} ${unit} rupees` : spokenRupees(Number(n.replace(/,/g, ""))),
    )
    .replace(/\+(\d[\d -]{7,16}\d)/g, (_, n: string) => `plus ${n.split(/[ -]+/).map((g) => g.split("").join(" ")).join(", ")}`)
    .replace(/[*#`>|~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// The shortest text ending in sentence punctuation followed by a space, or a line break.
const SENTENCE = /^([\s\S]*?(?:[.!?…]+["')\]]*(?=\s)|\n))/;
// Long text without punctuation is cut at a comma or space after this many characters.
const MAX_CHUNK = 220;
// Speech requests open at once: the one playing and the next. ElevenLabs' free plan refuses a third (429).
const MAX_REQUESTS = 2;

type Output = { audio(chunk: Buffer): void; mark(name: string): void; clear(): void };

let speakers = 0;

export class Speaker {
  /** Everything handed to speech so far. */
  spoken = "";
  /** The sentences the phone finished playing: what the caller heard when interrupted. */
  heardText = "";
  interrupted = false;
  /** When the first audio went to the phone (epoch ms); null until then. */
  firstAudioAt: number | null = null;
  /** Resolves once everything was heard, or the speaker was interrupted. */
  readonly played: Promise<void>;

  private readonly id = `s${++speakers}`;
  private readonly abort = new AbortController();
  /** Sentences sent to the phone and not yet played, by mark name. */
  private readonly marks = new Map<string, string>();
  private buffer = "";
  private pending = 0;
  private sentences = 0;
  private ended = false;
  private chain = Promise.resolve();
  private requests = 0;
  private readonly waiting: (() => void)[] = [];
  private done!: () => void;
  private readonly tts: TTSProvider;
  private readonly language: string;
  private readonly out: Output;
  private readonly onError: (err: unknown) => void;
  private readonly style: VoiceStyle;

  constructor(tts: TTSProvider, language: string, out: Output, onError: (err: unknown) => void, style: VoiceStyle = {}) {
    this.tts = tts;
    this.style = style;
    this.language = language;
    this.out = out;
    this.onError = onError;
    this.played = new Promise((resolve) => (this.done = resolve));
  }

  /** Whether audio is still being made or played. */
  get active() {
    return !this.interrupted && !(this.ended && this.pending === 0 && this.marks.size === 0);
  }

  push(text: string) {
    if (this.interrupted) return;
    this.buffer += text;
    for (let m = SENTENCE.exec(this.buffer); m; m = SENTENCE.exec(this.buffer)) {
      this.say(m[1] ?? "");
      this.buffer = this.buffer.slice(m[0].length);
    }
    if (this.buffer.length > MAX_CHUNK) {
      const cut = Math.max(this.buffer.lastIndexOf(", ", MAX_CHUNK), this.buffer.lastIndexOf(" ", MAX_CHUNK));
      if (cut > 0) {
        this.say(this.buffer.slice(0, cut + 1));
        this.buffer = this.buffer.slice(cut + 1);
      }
    }
  }

  /** No more text is coming; speak what is left. */
  end() {
    if (this.ended) return;
    this.say(this.buffer);
    this.buffer = "";
    this.ended = true;
    this.check();
  }

  /** The caller started talking: stop now and drop audio not yet played. */
  interrupt() {
    if (this.interrupted || !this.active) return;
    this.interrupted = true;
    this.abort.abort();
    this.out.clear();
    this.done();
  }

  /** The phone finished playing up to this mark. */
  heard(name: string) {
    const sentence = this.marks.get(name);
    if (sentence === undefined) return;
    this.marks.delete(name);
    this.heardText += (this.heardText ? " " : "") + sentence;
    this.check();
  }

  private say(text: string) {
    const sentence = forSpeech(text);
    if (!sentence || this.interrupted) return;
    this.spoken += (this.spoken ? " " : "") + sentence;
    const name = `${this.id}-${++this.sentences}`;
    const options = { language: this.language, signal: this.abort.signal, ...this.style };
    // The request starts here, while the sentence before is still playing, once a request slot is free.
    const audio = this.slot().then(() => this.retried(this.tts.synthesize(sentence, options), sentence, options));
    this.pending++;
    this.chain = this.chain
      .then(async () => {
        try {
          for await (const chunk of await audio) {
            if (this.interrupted) return;
            this.firstAudioAt ??= Date.now();
            this.out.audio(chunk);
          }
        } finally {
          this.release();
        }
        if (this.interrupted) return;
        this.marks.set(name, sentence);
        this.out.mark(name);
      })
      .catch((err: unknown) => {
        if (!this.interrupted) this.onError(err);
      })
      .finally(() => {
        this.pending--;
        this.check();
      });
  }

  /** Waits for one of the MAX_REQUESTS request slots; a freed slot passes straight to the oldest waiter. */
  private async slot() {
    if (this.requests < MAX_REQUESTS) this.requests++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.requests--;
  }

  /** One retry if a sentence fails before any audio arrives. */
  private async *retried(
    first: AsyncIterable<Buffer>,
    sentence: string,
    options: { language: string; signal: AbortSignal } & VoiceStyle,
  ): AsyncGenerator<Buffer> {
    let received = false;
    try {
      for await (const chunk of first) {
        received = true;
        yield chunk;
      }
    } catch (err) {
      if (received || this.interrupted) throw err;
      yield* this.tts.synthesize(sentence, options);
    }
  }

  private check() {
    if (!this.active) this.done();
  }
}
