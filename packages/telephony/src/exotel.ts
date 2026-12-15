// Exotel (India) through the Voicebot applet: a flow in Exotel's dashboard streams the call to our WebSocket, so calls
// reach the stream with no inbound webhook (`answersByStream`). Exotel signs nothing, so every URL we give it carries
// a token derived from the API token (the Voicebot applet moves the stream URL's into the start event's parameters). Voicebot audio is 16-bit PCM at 8 kHz in chunks of at least 100 ms; we speak
// mu-law, so audio is converted both ways and buffered into whole chunks. There is no transfer API, and closing the
// stream moves the flow on (end it with a Hangup applet), which is how we hang up.
import { createHmac, timingSafeEqual } from "node:crypto";
import { fromPcm, toPcm } from "./pcm.ts";
import { downloadRecording, TelephonyError, type CallStatus, type TelephonyProvider } from "./types.ts";

const STATUS: Record<string, CallStatus> = {
  queued: "QUEUED",
  ringing: "RINGING",
  "in-progress": "IN_PROGRESS",
  answered: "IN_PROGRESS",
  completed: "COMPLETED",
  busy: "BUSY",
  "no-answer": "NO_ANSWER",
  failed: "FAILED",
  canceled: "CANCELED",
};

/** 20 ms and 100 ms of 8 kHz audio, in samples: Exotel wants multiples of the first, at least the second. */
const FRAME = 160;
const MIN_CHUNK = 800;
const SILENCE = 0xff;

/** +digits from what Exotel writes: 0XXXXXXXXXX and 10-digit Indian numbers, 91XXXXXXXXXX, or +digits. */
export function exotelNumber(n: string) {
  const d = n.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  if (/^0\d{10}$/.test(d)) return `+91${d.slice(1)}`;
  if (/^\d{10}$/.test(d)) return `+91${d}`;
  return d ? `+${d}` : "";
}

/** The token every URL given to Exotel carries (Exotel signs nothing): shown to the admin in the stream URL. */
export const exotelToken = (apiToken: string) => createHmac("sha256", apiToken).update("exotel-webhook").digest("hex");

export type ExotelCredentials = {
  apiKey: string;
  apiToken: string;
  accountSid: string;
  /** The flow (app) with the Voicebot applet that outbound calls run. */
  appId?: string;
  /** api.exotel.com (Singapore) or api.in.exotel.com (Mumbai): the account's own cluster. */
  host?: string;
};

export function exotelProvider(c: ExotelCredentials, http: typeof fetch = fetch): TelephonyProvider {
  const host = c.host || "api.exotel.com";
  const auth = `Basic ${Buffer.from(`${c.apiKey}:${c.apiToken}`).toString("base64")}`;
  const base = `https://${host}/v1/Accounts/${encodeURIComponent(c.accountSid)}`;
  const token = exotelToken(c.apiToken);
  const tokenOk = (url: string) => {
    const given = Buffer.from(new URL(url).searchParams.get("token") ?? "");
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const withToken = (url: string) => {
    const u = new URL(url);
    u.searchParams.set("token", token);
    return u.toString();
  };

  const request = async <T>(path: string, form: URLSearchParams): Promise<T> => {
    let res: Response;
    try {
      res = await http(`${base}${path}`, {
        method: "POST",
        headers: { authorization: auth, "content-type": "application/x-www-form-urlencoded" },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new TelephonyError("Exotel could not be reached", { cause: err });
    }
    const data = (await res.json().catch(() => ({}))) as T & { RestException?: { Message?: string } };
    if (!res.ok) throw new TelephonyError(`Exotel answered ${res.status}: ${data.RestException?.Message ?? "unknown error"}`, { cause: { status: res.status } });
    return data;
  };

  /** Per stream: whether it carries PCM (else mu-law) and the audio not yet sent as a whole chunk. */
  const streams = new Map<string, { pcm: boolean; pending: Buffer }>();
  const stateOf = (id: string) => {
    let s = streams.get(id);
    if (!s) streams.set(id, (s = { pcm: true, pending: Buffer.alloc(0) }));
    return s;
  };
  const media = (id: string, ulaw: Buffer) =>
    JSON.stringify({ event: "media", stream_sid: id, media: { payload: (stateOf(id).pcm ? toPcm(ulaw) : ulaw).toString("base64") } });

  return {
    name: "exotel",
    answersByStream: true,
    hangsUpByClosingStream: true,

    webhookUrl: withToken,
    verifyWebhook: ({ url }) => tokenOk(url),
    verifyStream: tokenOk,

    // Exotel's flow connects calls to the stream itself; these answer webhooks Exotel never calls.
    connectToStream: () => "",
    sayAndHangUp: () => "",

    statusOf(params) {
      const duration = Number(params.ConversationDuration);
      return {
        providerCallId: params.CallSid ?? "",
        status: STATUS[(params.Status ?? "").toLowerCase()] ?? null,
        durationSec: params.ConversationDuration !== undefined && Number.isFinite(duration) ? duration : null,
      };
    },

    async placeCall({ to, from, statusCallbackUrl, timeLimitSec }) {
      if (!c.appId) throw new TelephonyError("Set the Exotel connection's App ID (the flow with the Voicebot applet) to place calls");
      const form = new URLSearchParams({
        From: to, // Exotel calls From first, then runs the flow
        CallerId: from,
        Url: `http://my.exotel.com/${c.accountSid}/exoml/start_voice/${c.appId}`,
        TimeLimit: String(Math.min(Math.max(timeLimitSec, 30), 14_400)),
        StatusCallback: withToken(statusCallbackUrl),
        StatusCallbackContentType: "application/json",
      });
      form.append("StatusCallbackEvents[0]", "terminal");
      form.append("StatusCallbackEvents[1]", "answered");
      const sent = await request<{ Call?: { Sid?: string } }>("/Calls/connect.json", form);
      if (!sent.Call?.Sid) throw new TelephonyError("Exotel accepted the call but returned no id");
      return { providerCallId: sent.Call.Sid };
    },

    // Inbound: the JSON a Connect applet's Programmable Connect dynamic URL answers (GET /voice/exotel/connect-to).
    // playback_to "callee" is the documented value: the caller hears the notice from a greeting applet before Connect.
    bridgeMarkup: ({ to, notice, timeoutSec }) =>
      JSON.stringify({
        destination: { numbers: [to] },
        record: true,
        recording_channels: "dual",
        max_ringing_duration: timeoutSec,
        start_call_playback: { playback_to: "callee", type: "text", value: notice },
      }),
    // Exotel puts RecordingUrl in the status callback.
    bridgeRecordingOf: (params) => (params.RecordingUrl && params.CallSid ? { recordingId: params.CallSid, url: params.RecordingUrl } : null),

    // Calls/connect rings From first, then To, and records both (no whisper on this API).
    async placeBridge({ from, first, then, statusCallbackUrl, timeLimitSec }) {
      const form = new URLSearchParams({
        From: first,
        To: then,
        CallerId: from,
        Record: "true",
        RecordingChannels: "dual",
        TimeLimit: String(Math.min(Math.max(timeLimitSec, 30), 14_400)),
        StatusCallback: withToken(statusCallbackUrl),
        StatusCallbackContentType: "application/json",
      });
      form.append("StatusCallbackEvents[0]", "terminal");
      const sent = await request<{ Call?: { Sid?: string } }>("/Calls/connect.json", form);
      if (!sent.Call?.Sid) throw new TelephonyError("Exotel accepted the call but returned no id");
      return { providerCallId: sent.Call.Sid };
    },

    fetchRecording: (url) => downloadRecording(url, { http, auth, hosts: ["exotel.com", "exotel.in"], name: "Exotel" }),

    async sendSms({ from, to, text, dlt }) {
      const form = new URLSearchParams({ From: from, To: to, Body: text });
      if (dlt) {
        form.set("DltEntityId", dlt.entityId);
        form.set("DltTemplateId", dlt.templateId);
      }
      const sent = await request<{ SMSMessage?: { Sid?: string } }>("/Sms/send.json", form);
      return { messageId: sent.SMSMessage?.Sid ?? "" };
    },

    parseSms: ({ params: p }) => (p.SmsSid && p.Body !== undefined ? { messageId: p.SmsSid, from: exotelNumber(p.From ?? ""), to: exotelNumber(p.To ?? ""), text: p.Body } : null),

    // Closing the stream ends the Voicebot applet (hangsUpByClosingStream); there is no hang-up call to make.
    async endCall() {},

    async transferCall() {
      throw new TelephonyError("Exotel cannot transfer a live call by API; add a Connect applet after the Voicebot applet in the flow instead");
    },

    async configureNumber(number) {
      // shortcut: the ExoPhone is not checked against the account and is pointed at the flow in Exotel's dashboard,
      // not by API (only a v2 beta endpoint does that); upgrade when that endpoint is stable.
      return { providerNumberId: exotelNumber(number) };
    },

    parseMedia(message) {
      let m: {
        event?: string;
        stream_sid?: string;
        start?: { stream_sid?: string; call_sid?: string; from?: string; to?: string; custom_parameters?: Record<string, string>; media_format?: { encoding?: string } };
        media?: { payload?: string };
        mark?: { name?: string };
        dtmf?: { digit?: string };
      };
      try {
        m = JSON.parse(message);
      } catch {
        return { type: "other" };
      }
      const id = m.stream_sid ?? m.start?.stream_sid ?? "";
      switch (m.event) {
        case "start": {
          stateOf(id).pcm = !/(mu-?law|ulaw|pcmu)/i.test(m.start?.media_format?.encoding ?? "");
          // The Voicebot applet moves the URL's query (our `token`) into custom_parameters; the stream route checks it.
          return {
            type: "start",
            streamId: id,
            providerCallId: m.start?.call_sid ?? "",
            parameters: m.start?.custom_parameters ?? {},
            from: exotelNumber(m.start?.from ?? ""),
            to: exotelNumber(m.start?.to ?? ""),
          };
        }
        case "media": {
          if (!m.media?.payload) return { type: "other" };
          const data = Buffer.from(m.media.payload, "base64");
          return { type: "audio", audio: stateOf(id).pcm ? fromPcm(data) : data };
        }
        case "mark":
          return { type: "mark", name: m.mark?.name ?? "" };
        case "dtmf":
          return { type: "dtmf", digit: m.dtmf?.digit ?? "" };
        case "stop":
          streams.delete(id);
          return { type: "stop" };
        default:
          return { type: "other" };
      }
    },

    audioMessage(streamId, audio) {
      const s = stateOf(streamId);
      s.pending = Buffer.concat([s.pending, audio]);
      if (s.pending.length < MIN_CHUNK) return [];
      const whole = s.pending.length - (s.pending.length % FRAME);
      const chunk = s.pending.subarray(0, whole);
      s.pending = Buffer.from(s.pending.subarray(whole));
      return [media(streamId, chunk)];
    },

    /** A sentence ended: what is left goes out padded with silence to a whole chunk, then the mark. */
    markMessage(streamId, name) {
      const s = stateOf(streamId);
      const out: string[] = [];
      if (s.pending.length > 0) {
        const size = Math.max(MIN_CHUNK, Math.ceil(s.pending.length / FRAME) * FRAME);
        out.push(media(streamId, Buffer.concat([s.pending, Buffer.alloc(size - s.pending.length, SILENCE)])));
        s.pending = Buffer.alloc(0);
      }
      out.push(JSON.stringify({ event: "mark", stream_sid: streamId, mark: { name } }));
      return out;
    },

    clearMessage(streamId) {
      stateOf(streamId).pending = Buffer.alloc(0);
      return JSON.stringify({ event: "clear", stream_sid: streamId });
    },
  } satisfies TelephonyProvider;
}
