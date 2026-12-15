import { createHmac, timingSafeEqual } from "node:crypto";
import { downloadRecording, TelephonyError, type AnsweredBy, type BridgeOptions, type CallStatus, type TelephonyProvider } from "./types.ts";

const STATUS: Record<string, CallStatus> = {
  queued: "QUEUED",
  initiated: "QUEUED",
  ringing: "RINGING",
  "in-progress": "IN_PROGRESS",
  answered: "IN_PROGRESS",
  completed: "COMPLETED",
  busy: "BUSY",
  "no-answer": "NO_ANSWER",
  failed: "FAILED",
  canceled: "CANCELED",
};

export const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** A status callback in Twilio's form fields (Telnyx TeXML sends the same ones). */
export function twimlStatusOf(params: Record<string, string>) {
  const duration = Number(params.CallDuration);
  return {
    providerCallId: params.CallSid ?? "",
    status: STATUS[params.CallStatus ?? ""] ?? null,
    durationSec: params.CallDuration !== undefined && Number.isFinite(duration) ? duration : null,
  };
}

/** Asynchronous AMD with DetectMessageEnd, in Twilio's form fields (Telnyx TeXML takes the same ones). */
export const twimlMachineDetection = (callbackUrl: string) => ({
  MachineDetection: "DetectMessageEnd",
  AsyncAmd: "true",
  AsyncAmdStatusCallback: callbackUrl,
  AsyncAmdStatusCallbackMethod: "POST",
});

const MESSAGE_ENDED = ["machine_end_beep", "machine_end_silence", "machine_end_other"];

/** An AsyncAmdStatusCallback's AnsweredBy: machine_end_* come after the greeting; machine_start and fax before it. */
export function twimlAnsweredByOf(params: Record<string, string>): AnsweredBy | null {
  const answeredBy = params.AnsweredBy;
  const result =
    answeredBy === "human" ? "human" : answeredBy === "unknown" ? "unknown" : answeredBy && (MESSAGE_ENDED.includes(answeredBy) || answeredBy === "machine_start" || answeredBy === "fax") ? "machine" : null;
  return result && { providerCallId: params.CallSid ?? "", result, beepDone: MESSAGE_ENDED.includes(answeredBy!) };
}

/** Human bridge markup in TwiML (Telnyx TeXML takes the same, without the whisper). `whisper`: false leaves out <Number url>. */
export function twimlBridge({ to, notice, actionUrl, recordingUrl, whisperUrl, timeoutSec }: BridgeOptions, whisper = true) {
  const number = whisper ? `<Number url="${xml(whisperUrl)}" method="POST">${xml(to)}</Number>` : `<Number>${xml(to)}</Number>`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xml(notice)}</Say>` +
    `<Dial action="${xml(actionUrl)}" method="POST" timeout="${timeoutSec}" record="record-from-answer-dual" ` +
    `recordingStatusCallback="${xml(recordingUrl)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed">${number}</Dial></Response>`
  );
}

/** A recordingStatusCallback (Twilio's fields; Telnyx TeXML sends the same). */
export const twimlRecordingOf = (params: Record<string, string>) =>
  params.RecordingUrl && params.RecordingSid ? { recordingId: params.RecordingSid, url: params.RecordingUrl } : null;

/** X-Twilio-Signature: base64 HMAC-SHA1 of the URL followed by every parameter, sorted, as name+value. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>) {
  const payload = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(payload).digest("base64");
}

type Credentials = {
  accountSid: string;
  authToken: string;
  /** Signs webhooks when it is not the auth token (SignalWire's signing key). */
  signingKey?: string;
  /** BYOC trunk that outbound calls from SIP numbers go through (the `Byoc` parameter of Calls). */
  byocTrunkSid?: string;
  /** "signalwire" for SignalWire's Twilio-compatible LaML API. */
  name?: string;
};

/** Twilio over its REST API and Media Streams. Plain fetch: no SDK. */
export function twilioProvider(
  { accountSid, authToken, signingKey, byocTrunkSid, name = "twilio" }: Credentials,
  api = "https://api.twilio.com",
  http: typeof fetch = fetch,
): TelephonyProvider {
  const auth = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;
  const base = `${api}/2010-04-01/Accounts/${accountSid}`;

  const request = async <T>(path: string, form?: URLSearchParams): Promise<T> => {
    let res: Response;
    try {
      res = await http(`${base}${path}`, {
        method: form ? "POST" : "GET",
        headers: { authorization: auth, ...(form && { "content-type": "application/x-www-form-urlencoded" }) },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new TelephonyError(`${name === "twilio" ? "Twilio" : "SignalWire"} could not be reached`, { cause: err });
    }
    const body = (await res.json().catch(() => ({}))) as T & { message?: string; code?: number };
    if (!res.ok) throw new TelephonyError(`${name === "twilio" ? "Twilio" : "SignalWire"} answered ${res.status}: ${body.message ?? "unknown error"}`, { cause: { status: res.status } });
    return body;
  };

  const connect = (streamUrl: string, parameters: Record<string, string>) =>
    `<Connect><Stream url="${xml(streamUrl)}">${Object.entries(parameters)
      .map(([name, value]) => `<Parameter name="${xml(name)}" value="${xml(value)}"/>`)
      .join("")}</Stream></Connect>`;
  // Runs only if our stream closes while the caller is still on the line, i.e. when we failed.
  const fallback = "<Say>Sorry, something went wrong on our side. Please call again.</Say><Hangup/>";

  return {
    name,

    verifyWebhook({ url, params, headers }) {
      // SignalWire sends its own header name with Twilio's algorithm.
      const signature = headers["x-twilio-signature"] ?? headers["x-signalwire-signature"];
      if (typeof signature !== "string") return false;
      const expected = Buffer.from(twilioSignature(signingKey ?? authToken, url, params));
      const given = Buffer.from(signature);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },

    connectToStream: (streamUrl, parameters) => `<?xml version="1.0" encoding="UTF-8"?><Response>${connect(streamUrl, parameters)}${fallback}</Response>`,

    sayAndHangUp: (message) => `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xml(message)}</Say><Hangup/></Response>`,

    statusOf: twimlStatusOf,

    answeredByOf: twimlAnsweredByOf,

    async placeCall({ to, from, streamUrl, parameters, statusCallbackUrl, timeLimitSec, machineDetection, sip }) {
      if (sip && !byocTrunkSid) throw new TelephonyError("Add the BYOC trunk SID to this Twilio connection to call from SIP numbers");
      const form = new URLSearchParams({
        To: to,
        From: from,
        Twiml: `<Response>${connect(streamUrl, parameters)}${fallback}</Response>`,
        StatusCallback: statusCallbackUrl,
        TimeLimit: String(timeLimitSec),
        ...(sip && byocTrunkSid && { Byoc: byocTrunkSid }),
        ...(machineDetection && twimlMachineDetection(machineDetection.callbackUrl)),
      });
      for (const event of ["initiated", "ringing", "answered", "completed"]) form.append("StatusCallbackEvent", event);
      const call = await request<{ sid: string }>("/Calls.json", form);
      return { providerCallId: call.sid };
    },

    bridgeMarkup: (o) => twimlBridge(o),
    // Runs on the dialed person's leg after they answer, before the two are connected.
    whisperMarkup: (notice) => `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xml(notice)}</Say></Response>`,
    bridgeRecordingOf: twimlRecordingOf,

    async placeBridge({ from, first, answerUrl, statusCallbackUrl, timeLimitSec }) {
      const form = new URLSearchParams({ To: first, From: from, Url: answerUrl, Method: "POST", StatusCallback: statusCallbackUrl, TimeLimit: String(timeLimitSec) });
      for (const event of ["initiated", "ringing", "answered", "completed"]) form.append("StatusCallbackEvent", event);
      const call = await request<{ sid: string }>("/Calls.json", form);
      return { providerCallId: call.sid };
    },

    // RecordingUrl names the recording without a format; ".wav" asks for the two-channel WAV.
    fetchRecording: (url) => downloadRecording(/\.(wav|mp3)$/.test(url) ? url : `${url}.wav`, { http, auth, hosts: [new URL(api).hostname], name: name === "twilio" ? "Twilio" : "SignalWire" }),

    async sendSms({ from, to, text }) {
      // Twilio has no DLT parameters: India's template is matched on Twilio's side by its text.
      const sent = await request<{ sid?: string }>("/Messages.json", new URLSearchParams({ From: from, To: to, Body: text }));
      return { messageId: sent.sid ?? "" };
    },

    // A status callback has MessageStatus; an inbound message has a Body (empty for a picture message).
    parseSms: ({ params: p }) =>
      p.MessageSid && p.Body !== undefined && !p.MessageStatus ? { messageId: p.MessageSid, from: p.From ?? "", to: p.To ?? "", text: p.Body } : null,

    async configureSmsWebhook({ providerNumberId, url }) {
      await request(`/IncomingPhoneNumbers/${encodeURIComponent(providerNumberId)}.json`, new URLSearchParams({ SmsUrl: url, SmsMethod: "POST" }));
    },

    async endCall(providerCallId) {
      await request(`/Calls/${encodeURIComponent(providerCallId)}.json`, new URLSearchParams({ Status: "completed" }));
    },

    async transferCall(providerCallId, to, actionUrl) {
      // Modifying a live call with new TwiML; for an inbound call the person sees the caller's number.
      const twiml = `<Response><Dial action="${xml(actionUrl)}" method="POST" timeout="25">${xml(to)}</Dial></Response>`;
      await request(`/Calls/${encodeURIComponent(providerCallId)}.json`, new URLSearchParams({ Twiml: twiml }));
    },

    async configureNumber(number, { voiceUrl, statusCallbackUrl }) {
      const list = await request<{ incoming_phone_numbers?: { sid: string }[] }>(
        `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}`,
      );
      const sid = list.incoming_phone_numbers?.[0]?.sid;
      if (!sid) throw new TelephonyError(`${number} is not a number in this Twilio account`);
      await request(
        `/IncomingPhoneNumbers/${sid}.json`,
        new URLSearchParams({ VoiceUrl: voiceUrl, VoiceMethod: "POST", StatusCallback: statusCallbackUrl, StatusCallbackMethod: "POST" }),
      );
      return { providerNumberId: sid };
    },

    parseMedia(message) {
      let m: {
        event?: string;
        streamSid?: string;
        start?: { streamSid?: string; callSid?: string; customParameters?: Record<string, string> };
        media?: { track?: string; payload?: string };
        mark?: { name?: string };
        dtmf?: { digit?: string };
      };
      try {
        m = JSON.parse(message);
      } catch {
        return { type: "other" };
      }
      switch (m.event) {
        case "start":
          return {
            type: "start",
            streamId: m.start?.streamSid ?? m.streamSid ?? "",
            providerCallId: m.start?.callSid ?? "",
            parameters: m.start?.customParameters ?? {},
          };
        case "media":
          return m.media?.payload && m.media.track !== "outbound"
            ? { type: "audio", audio: Buffer.from(m.media.payload, "base64") }
            : { type: "other" };
        case "mark":
          return { type: "mark", name: m.mark?.name ?? "" };
        case "dtmf":
          return { type: "dtmf", digit: m.dtmf?.digit ?? "" };
        case "stop":
          return { type: "stop" };
        default:
          return { type: "other" };
      }
    },

    audioMessage: (streamId, audio) => JSON.stringify({ event: "media", streamSid: streamId, media: { payload: audio.toString("base64") } }),
    markMessage: (streamId, name) => JSON.stringify({ event: "mark", streamSid: streamId, mark: { name } }),
    clearMessage: (streamId) => JSON.stringify({ event: "clear", streamSid: streamId }),
  } satisfies TelephonyProvider;
}

/** From `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`. */
export function twilioFromEnv(env: Record<string, string | undefined> = process.env) {
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const authToken = env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) return null;
  return twilioProvider({ accountSid, authToken, byocTrunkSid: env.TWILIO_BYOC_TRUNK_SID || undefined });
}
