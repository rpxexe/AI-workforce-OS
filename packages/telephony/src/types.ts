// Telephony behind one interface: call control, webhooks and the live media stream. Audio is
// always 8 kHz mono mu-law, the format phone networks carry, so STT and TTS work in it too.

export type CallStatus = "QUEUED" | "RINGING" | "IN_PROGRESS" | "COMPLETED" | "BUSY" | "NO_ANSWER" | "FAILED" | "CANCELED";
export const ENDED_STATUSES: readonly CallStatus[] = ["COMPLETED", "BUSY", "NO_ANSWER", "FAILED", "CANCELED"];

/** What the provider says over the media stream, in our terms. */
export type MediaEvent =
  /** `from`/`to`: providers whose calls arrive on the stream with no webhook first (`answersByStream`). */
  | { type: "start"; streamId: string; providerCallId: string; parameters: Record<string, string>; from?: string; to?: string }
  | { type: "audio"; audio: Buffer }
  /** Audio sent before the mark with this name has finished playing (or was cleared). */
  | { type: "mark"; name: string }
  | { type: "dtmf"; digit: string }
  | { type: "stop" }
  | { type: "other" };

/** The number in a SIP request URI (`sip:+919811000001@x.y;transport=udp`); anything else is returned unchanged. */
export const numberFromSipUri = (to: string) => {
  if (!/^sips?:/i.test(to)) return to;
  const user = to.replace(/^sips?:/i, "").split(/[@;?]/)[0] ?? "";
  try {
    return decodeURIComponent(user);
  } catch {
    return user; // malformed % escape: the number will not match any of ours
  }
};

export class TelephonyError extends Error {}

export type DialResult = "COMPLETED" | "NO_ANSWER" | "BUSY" | "CANCELED" | "FAILED";

/** Reads a <Dial action> webhook (Twilio's fields; TeXML uses the same): how the dial ended and how long they talked. */
export function dialResultOf(params: Record<string, string>): { status: DialResult; talkSec: number | null } {
  const raw = (params.DialCallStatus ?? "").toLowerCase();
  const status: DialResult =
    raw === "completed" || raw === "answered" ? "COMPLETED" : raw === "busy" ? "BUSY" : raw === "no-answer" ? "NO_ANSWER" : raw === "canceled" ? "CANCELED" : "FAILED";
  const talk = Number(params.DialCallDuration);
  return { status, talkSec: Number.isFinite(talk) && params.DialCallDuration !== undefined ? talk : null };
}

/** Markup that ends the call (after a transfer the person and the caller talked). */
export const HANG_UP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

export type Webhook = {
  /** The exact public URL the provider called. */
  url: string;
  /** The form-encoded body, parsed. */
  params: Record<string, string>;
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
};

/** What was said on a delegated call, read from the provider's final webhook. */
export type DelegatedReport = { summary: string; turns: { speaker: "CUSTOMER" | "EMPLOYEE"; text: string; offsetMs: number }[] };

/** A delegated call's recording, downloaded from the provider, in the provider's own format. */
export type DelegatedRecording = { audio: Buffer; contentType: string };

export type AnsweredBy = { providerCallId: string; result: "human" | "machine" | "unknown"; beepDone: boolean };

/** What goes over the media socket. */
export type Outgoing = string | Buffer | (string | Buffer)[];

export interface TelephonyProvider {
  readonly name: string;
  /**
   * The provider's own AI agent talks on the call (OmniDimension): no media stream, no speech providers, outbound
   * only, and the transcript arrives with the final status webhook (`reportOf`).
   */
  readonly delegated?: boolean;
  reportOf?(params: Record<string, string>): DelegatedReport | null;
  /**
   * Downloads a delegated call's recording named in its final webhook: null when the call has none, throws while the
   * provider is still preparing it. `readyAt` is when the provider says it can be downloaded.
   */
  recordingOf?(params: Record<string, string>): { readyAt: Date | null; download: () => Promise<DelegatedRecording> } | null;
  /** The address to give the provider for one of our webhooks, when it needs more than the plain URL (Telnyx: a secret token). */
  webhookUrl?(url: string): string;
  /** Whether a webhook really came from the provider. */
  verifyWebhook(webhook: Webhook): boolean;
  /** An inbound call webhook's call id and numbers (+digits); without it, Twilio's CallSid, From and To. */
  inboundOf?(params: Record<string, string>): { providerCallId: string; from: string; to: string };
  /** How a transfer's dial ended; without it, Twilio's fields (`dialResultOf`). null: an event that is not the end yet (the dial is still ringing). */
  dialResultOf?(params: Record<string, string>): { status: DialResult; talkSec: number | null } | null;
  /** What ends a call after a transfer talked; the TwiML `HANG_UP` without it. */
  readonly hangUp?: string;
  /** The media stream's start event carries no call id (Vonage): the signed stream token alone admits it. */
  readonly startsWithoutCallId?: boolean;
  /**
   * Providers whose transfer takes a URL rather than markup (Plivo): the markup that URL answers, dialing `to` and
   * posting the result to `actionUrl`. Served by POST /voice/<provider>/dial.
   */
  dialMarkup?(to: string, actionUrl: string): string;
  /**
   * Calls reach the media stream directly, with no inbound webhook (Exotel's Voicebot applet): the start event names
   * the call and its numbers, and the stream URL carries a token `verifyStream` checks.
   */
  readonly answersByStream?: boolean;
  verifyStream?(url: string): boolean;
  /** Closing our stream ends the call (the provider has no hang-up API we can use). */
  readonly hangsUpByClosingStream?: boolean;
  /** Webhook answer that connects the call to our media stream; `parameters` come back on its start event. */
  connectToStream(streamUrl: string, parameters: Record<string, string>): string;
  /** Webhook answer that tells the caller something and hangs up. */
  sayAndHangUp(message: string): string;
  /** Reads a call status webhook. */
  statusOf(params: Record<string, string>): { providerCallId: string; status: CallStatus | null; durationSec: number | null };
  placeCall(options: {
    to: string;
    from: string;
    streamUrl: string;
    parameters: Record<string, string>;
    statusCallbackUrl: string;
    /** Providers that fetch the call's markup when it is answered (Plivo): POST /voice/<provider>/answer?callId=. */
    answerUrl?: string;
    timeLimitSec: number;
    /** Delegated providers: the provider's id of the `from` number, and what the provider's agent is told. */
    fromNumberId?: string;
    context?: Record<string, string>;
    /** Ask the provider to detect an answering machine and post its result here (POST /voice/<provider>/amd?callId=). */
    machineDetection?: { callbackUrl: string };
    /** The `from` number is a SIP number: the call goes out through the customer's trunk. */
    sip?: true;
  }): Promise<{ providerCallId: string | null }>; // null: learned from the first status callback
  /**
   * Reads an answering machine detection webhook (null: not one). `beepDone`: the machine's greeting has ended, so a
   * message spoken now is recorded.
   */
  answeredByOf?(params: Record<string, string>): AnsweredBy | null;
  endCall(providerCallId: string): Promise<void>;
  /** Sends one text message. `dlt` is India's template registration: only providers that need it use it. */
  sendSms?(o: { from: string; to: string; text: string; dlt?: { entityId: string; templateId: string } }): Promise<{ messageId: string }>;
  /**
   * Hands a live call to a person: the call's markup is replaced by a <Dial> to `to`, which ends our media
   * stream. When the dial ends (talked, no answer, busy...) the provider posts its result to `actionUrl`
   * (read it with `dialResultOf`) and plays the markup that webhook answers.
   */
  transferCall(providerCallId: string, to: string, actionUrl: string): Promise<void>;
  /** Points a number the account owns at our webhooks. Fails if the account does not own it. */
  configureNumber(number: string, urls: { voiceUrl: string; statusCallbackUrl: string }): Promise<{ providerNumberId: string }>;
  /** `binary` is set (and `message` empty) only for a binary frame, which only Vonage sends; the rest is text. */
  parseMedia(message: string, binary?: Buffer): MediaEvent;
  /** Messages to send (text, or a Buffer for a binary frame); a provider that needs larger chunks may buffer and return none until it has enough. */
  audioMessage(streamId: string, audio: Buffer): Outgoing;
  markMessage(streamId: string, name: string): Outgoing;
  /** Drops audio not yet played: how barge-in stops the employee mid-sentence. */
  clearMessage(streamId: string): Outgoing;
  /**
   * Providers that send on their own clock (Vonage paces audio and emits marks locally, its socket has neither):
   * called when the stream starts with a way to send on the socket and to report events; returns a cleanup.
   */
  attach?(streamId: string, io: { send(message: string | Buffer): void; emit(event: MediaEvent): void }): () => void;
  /** Content type of the markup webhooks answer; text/xml without it. */
  readonly markupType?: string;
}
