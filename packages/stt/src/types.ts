export type STTEvent =
  /** Words heard so far that may still change. Used to notice the caller talking over the employee. */
  | { type: "partial"; text: string }
  /** The caller finished a turn: everything they said since the last one. */
  | { type: "turn"; text: string; /** The language heard, when listening for several (`languages`). */ language?: string }
  /** The connection failed for good; no more events follow. */
  | { type: "error"; error: Error };

export type STTStream = {
  /** 8 kHz mono mu-law audio, as the phone call delivers it. */
  send(audio: Buffer): void;
  close(): void;
};

export interface STTProvider {
  readonly name: string;
  /** `language` is an ISO 639-1 code such as "en". */
  /** Live transcription of a phone call. Providers that only read recorded files leave it out. */
  open?(options: {
    language: string;
    onEvent: (event: STTEvent) => void;
    /** Names and terms to listen for. */
    keyterms?: string[];
    /** A pause this long ends the caller's turn (provider default when absent). */
    endpointingMs?: number;
    /** Every language the caller may speak, `language` included; providers that can detect report it on each turn. */
    languages?: string[];
  }): STTStream;
  /** Transcribes a recorded file (a WhatsApp voice note, for example) in any format the provider reads. */
  transcribe?(audio: Buffer, options: { mimeType: string; language: string; signal?: AbortSignal; keyterms?: string[] }): Promise<string>;
}
