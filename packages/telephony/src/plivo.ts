// Plivo over its REST API (v1, Basic auth) and bidirectional Audio Streams. Unlike Twilio, Plivo fetches markup from
// URLs (answer, transfer) instead of taking it inline, names calls CallUUID, writes numbers without "+", signs
// webhooks with V3 (HMAC-SHA256 over the URL, sorted parameters and a nonce), and sends no stop event on the socket.
import { createHmac, timingSafeEqual } from "node:crypto";
import { downloadRecording, TelephonyError, type CallStatus, type DialResult, type TelephonyProvider } from "./types.ts";
import { xml } from "./twilio.ts";

const STATUS: Record<string, CallStatus> = {
  queued: "QUEUED",
  ringing: "RINGING",
  "in-progress": "IN_PROGRESS",
  completed: "COMPLETED",
  busy: "BUSY",
  "no-answer": "NO_ANSWER",
  timeout: "NO_ANSWER",
  failed: "FAILED",
  cancel: "CANCELED",
  canceled: "CANCELED",
};
const DIAL: Record<string, DialResult> = { completed: "COMPLETED", busy: "BUSY", "no-answer": "NO_ANSWER", timeout: "NO_ANSWER", cancel: "CANCELED" };

/** Plivo writes numbers as digits; ours are +digits. */
const plus = (n: string) => (n && !n.startsWith("+") && /^\d+$/.test(n) ? `+${n}` : n);
const digits = (n: string) => n.replace(/^\+/, "");

/**
 * The V3 string to sign, as Plivo's own SDK builds it (plivo-node `v3Security`): the URL without its query, then "?"
 * with the sorted query as k=v&k=v, a "." when both are present, the form parameters sorted by key as keyvalue, then
 * "." and the nonce. Not yet checked against a live request.
 */
export function plivoV3Payload(url: string, params: Record<string, string>, nonce: string) {
  const u = new URL(url);
  const query = [...u.searchParams.keys()].sort().map((k) => `${k}=${u.searchParams.get(k)}`).join("&");
  const body = Object.keys(params).sort().map((k) => k + params[k]).join("");
  let s = `${u.protocol}//${u.host}${u.pathname}`;
  if (query || body) s += "?";
  if (query) s += body ? `${query}.` : query;
  return `${s}${body}.${nonce}`;
}

export const plivoSignature = (authToken: string, url: string, params: Record<string, string>, nonce: string) =>
  createHmac("sha256", authToken).update(plivoV3Payload(url, params, nonce)).digest("base64");

/** extraHeaders as Plivo returns them: "a=1,b=2" (the docs also show ";"). */
const headerPairs = (raw: unknown) =>
  Object.fromEntries(
    String(raw ?? "")
      .split(/[,;]/)
      .map((p) => p.split("="))
      .filter((kv): kv is [string, string] => kv.length === 2 && Boolean(kv[0]))
      .map(([k, v]) => [k.trim(), v.trim()]),
  );

export function plivoProvider({ authId, authToken }: { authId: string; authToken: string }, api = "https://api.plivo.com", http: typeof fetch = fetch): TelephonyProvider {
  const auth = `Basic ${Buffer.from(`${authId}:${authToken}`).toString("base64")}`;
  const base = `${api}/v1/Account/${encodeURIComponent(authId)}`;

  const request = async <T>(method: "GET" | "POST" | "DELETE", path: string, body?: object): Promise<T> => {
    let res: Response;
    try {
      res = await http(`${base}${path}`, {
        method,
        headers: { authorization: auth, ...(body && { "content-type": "application/json" }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new TelephonyError("Plivo could not be reached", { cause: err });
    }
    const data = (await res.json().catch(() => ({}))) as T & { error?: string | { message?: string } };
    if (!res.ok) {
      const error = typeof data.error === "string" ? data.error : (data.error?.message ?? "unknown error");
      throw new TelephonyError(`Plivo answered ${res.status}: ${error}`, { cause: { status: res.status } });
    }
    return data;
  };

  const say = (message: string) => `<Speak>${xml(message)}</Speak>`;

  return {
    name: "plivo",

    verifyWebhook({ url, params, headers }) {
      const nonce = headers["x-plivo-signature-v3-nonce"];
      if (typeof nonce !== "string") return false;
      const expected = Buffer.from(plivoSignature(authToken, url, params, nonce));
      // Either header may list several signatures (one per active token), comma-separated.
      const given = [headers["x-plivo-signature-v3"], headers["x-plivo-signature-ma-v3"]]
        .flatMap((h) => (typeof h === "string" ? h.split(",") : []))
        .map((s) => Buffer.from(s.trim()));
      return given.some((g) => g.length === expected.length && timingSafeEqual(g, expected));
    },

    inboundOf: (params) => ({ providerCallId: params.CallUUID ?? "", from: plus(params.From ?? ""), to: plus(params.To ?? "") }),

    // Our stream parameters are hex and cuid ids, inside extraHeaders' letters-and-digits rule. keepCallAlive: the
    // markup after <Stream> runs only if our socket closes while the caller is on the line, i.e. when we failed.
    connectToStream: (streamUrl, parameters) =>
      `<?xml version="1.0" encoding="UTF-8"?><Response><Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000" extraHeaders="${xml(
        Object.entries(parameters).map(([k, v]) => `${k}=${v}`).join(","),
      )}">${xml(streamUrl)}</Stream>${say("Sorry, something went wrong on our side. Please call again.")}<Hangup/></Response>`,

    sayAndHangUp: (message) => `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message)}<Hangup/></Response>`,

    statusOf(params) {
      const duration = Number(params.BillDuration ?? params.Duration);
      return {
        providerCallId: params.CallUUID ?? "",
        status: STATUS[(params.CallStatus ?? "").toLowerCase()] ?? null,
        durationSec: (params.BillDuration ?? params.Duration) !== undefined && Number.isFinite(duration) ? duration : null,
      };
    },

    dialResultOf(params) {
      const talk = Number(params.DialBLegDuration);
      return { status: DIAL[(params.DialStatus ?? "").toLowerCase()] ?? "FAILED", talkSec: params.DialBLegDuration !== undefined && Number.isFinite(talk) ? talk : null };
    },

    dialMarkup: (to, actionUrl) =>
      `<?xml version="1.0" encoding="UTF-8"?><Response><Dial action="${xml(actionUrl)}" method="POST" timeout="25"><Number>${xml(digits(to))}</Number></Dial></Response>`,

    // Dial has no record attribute: <Record startOnDialAnswer> records the dial, stereo (one leg per channel), as WAV.
    // confirmSound (on Dial) is played to the dialed person when they answer: the whisper.
    // unconfirmed: whether Plivo connects after confirmSound when no confirmKey is set; check on a live call.
    bridgeMarkup: ({ to, notice, actionUrl, recordingUrl, whisperUrl, timeoutSec }) =>
      `<?xml version="1.0" encoding="UTF-8"?><Response>${say(notice)}` +
      `<Record startOnDialAnswer="true" recordChannelType="stereo" fileFormat="wav" redirect="false" maxLength="14400" callbackUrl="${xml(recordingUrl)}" callbackMethod="POST"/>` +
      `<Dial action="${xml(actionUrl)}" method="POST" timeout="${timeoutSec}" confirmSound="${xml(whisperUrl)}"><Number>${xml(digits(to))}</Number></Dial></Response>`,
    whisperMarkup: (notice) => `<?xml version="1.0" encoding="UTF-8"?><Response>${say(notice)}</Response>`,
    bridgeRecordingOf: (params) => (params.RecordUrl && params.RecordingID ? { recordingId: params.RecordingID, url: params.RecordUrl } : null),

    async placeBridge({ from, first, answerUrl, statusCallbackUrl, timeLimitSec }) {
      await request("POST", "/Call/", {
        from: digits(from),
        to: digits(first),
        answer_url: answerUrl,
        answer_method: "POST",
        hangup_url: statusCallbackUrl,
        hangup_method: "POST",
        ring_url: statusCallbackUrl,
        ring_method: "POST",
        time_limit: Math.min(Math.max(timeLimitSec, 30), 14_400),
      });
      return { providerCallId: null }; // named by the answer and status callbacks, as for placeCall
    },

    fetchRecording: (url) => downloadRecording(url, { http, auth, hosts: ["plivo.com"], name: "Plivo" }),

    // shortcut: Plivo's docs list no fields for this callback; Machine=true|false is assumed, and no end-of-greeting
    // signal, so the session waits 30 s before leaving a message. Check against a live call.
    answeredByOf: (params) =>
      params.Machine === "true" || params.Machine === "false"
        ? { providerCallId: params.CallUUID ?? "", result: params.Machine === "true" ? "machine" : "human", beepDone: false }
        : null,

    async placeCall({ to, from, answerUrl, statusCallbackUrl, timeLimitSec, machineDetection }) {
      if (!answerUrl) throw new TelephonyError("Plivo needs an answer URL to place a call");
      await request("POST", "/Call/", {
        from: digits(from),
        to: digits(to),
        answer_url: answerUrl,
        answer_method: "POST",
        hangup_url: statusCallbackUrl,
        hangup_method: "POST",
        ring_url: statusCallbackUrl,
        ring_method: "POST",
        time_limit: Math.min(Math.max(timeLimitSec, 30), 14_400),
        ...(machineDetection && { machine_detection: "true", machine_detection_url: machineDetection.callbackUrl, machine_detection_method: "POST" }),
      });
      // The answer is a request_uuid, not the call's CallUUID: the answer and status callbacks (which carry our
      // callId) name it.
      return { providerCallId: null };
    },

    async sendSms({ from, to, text }) {
      // Plivo no longer carries domestic Indian SMS over DLT, so `dlt` is not sent.
      const sent = await request<{ message_uuid?: string[] }>("POST", "/Message/", { src: digits(from), dst: digits(to), text });
      return { messageId: sent.message_uuid?.[0] ?? "" };
    },

    // A delivery report has Status and no Text.
    parseSms: ({ params: p }) => (p.MessageUUID && p.Text !== undefined && !p.Status ? { messageId: p.MessageUUID, from: plus(p.From ?? ""), to: plus(p.To ?? ""), text: p.Text } : null),

    // providerNumberId is the number's application (configureNumber).
    async configureSmsWebhook({ providerNumberId, url }) {
      await request("POST", `/Application/${encodeURIComponent(providerNumberId)}/`, { message_url: url, message_method: "POST" });
    },

    async endCall(providerCallId) {
      // Always with an id: DELETE /Call/ without one hangs up every call on the account.
      if (!providerCallId) return;
      await request("DELETE", `/Call/${encodeURIComponent(providerCallId)}/`);
    },

    async transferCall(providerCallId, _to, actionUrl) {
      // Plivo transfers to a URL serving markup: our /dial webhook answers dialMarkup for this transfer.
      const dialUrl = actionUrl.replace(/\/transfer\?/, "/dial?");
      await request("POST", `/Call/${encodeURIComponent(providerCallId)}/`, { legs: "aleg", aleg_url: dialUrl, aleg_method: "POST" });
    },

    async configureNumber(number, { voiceUrl, statusCallbackUrl }) {
      const n = digits(number);
      try {
        await request("GET", `/Number/${encodeURIComponent(n)}/`);
      } catch (err) {
        if ((err as { cause?: { status?: number } }).cause?.status === 404) throw new TelephonyError(`${number} is not a number in this Plivo account`);
        throw err;
      }
      const app = await request<{ app_id?: string }>("POST", "/Application/", {
        app_name: `workforce_${n}`,
        answer_url: voiceUrl,
        answer_method: "POST",
        hangup_url: statusCallbackUrl,
        hangup_method: "POST",
      });
      if (!app.app_id) throw new TelephonyError("Plivo created the application but returned no id");
      await request("POST", `/Number/${encodeURIComponent(n)}/`, { app_id: app.app_id });
      return { providerNumberId: app.app_id };
    },

    parseMedia(message) {
      let m: {
        event?: string;
        streamId?: string;
        start?: { callId?: string; streamId?: string };
        media?: { track?: string; payload?: string };
        name?: string;
        dtmf?: { digit?: string };
        extra_headers?: string;
        extraHeaders?: string;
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
            streamId: m.start?.streamId ?? m.streamId ?? "",
            providerCallId: m.start?.callId ?? "",
            parameters: headerPairs(m.extra_headers ?? m.extraHeaders),
          };
        case "media":
          return m.media?.payload && m.media.track !== "outbound" ? { type: "audio", audio: Buffer.from(m.media.payload, "base64") } : { type: "other" };
        case "playedStream":
          return { type: "mark", name: m.name ?? "" };
        case "dtmf":
          return { type: "dtmf", digit: m.dtmf?.digit ?? "" };
        default:
          // No "stop": Plivo ends a stream by closing the socket.
          return { type: "other" };
      }
    },

    audioMessage: (_streamId, audio) => JSON.stringify({ event: "playAudio", media: { contentType: "audio/x-mulaw", sampleRate: 8000, payload: audio.toString("base64") } }),
    markMessage: (streamId, name) => JSON.stringify({ event: "checkpoint", streamId, name }),
    clearMessage: (streamId) => JSON.stringify({ event: "clearAudio", streamId }),
  } satisfies TelephonyProvider;
}
