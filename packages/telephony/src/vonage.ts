// Vonage Voice API: REST with an RS256 application JWT, NCCO answers fetched by URL (like Plivo), webhooks signed with
// an HS256 JWT, and a WebSocket carrying 16 kHz linear PCM as binary frames. The socket has no marks or clear, so
// audio is queued and paced at real time here, marks fire when the audio before them has been sent, and clear drops
// the queue. The session sees 8 kHz mu-law only; conversion happens at this edge.
import { createHash, createHmac, createSign, randomUUID, timingSafeEqual } from "node:crypto";
import { downsample, fromPcm, toPcm, upsample } from "./pcm.ts";
import { downloadRecording, TelephonyError, type CallStatus, type DialResult, type MediaEvent, type TelephonyProvider } from "./types.ts";

const STATUS: Record<string, CallStatus> = {
  started: "QUEUED",
  ringing: "RINGING",
  answered: "IN_PROGRESS",
  completed: "COMPLETED",
  busy: "BUSY",
  timeout: "NO_ANSWER",
  unanswered: "NO_ANSWER",
  failed: "FAILED",
  rejected: "FAILED",
  cancelled: "CANCELED",
};
const DIAL: Record<string, DialResult> = { completed: "COMPLETED", busy: "BUSY", timeout: "NO_ANSWER", unanswered: "NO_ANSWER", cancelled: "CANCELED" };

/** 20 ms of 16 kHz 16-bit audio, and its length in ms (640 bytes at 32 bytes per ms). */
const FRAME_BYTES = 640;
const FRAME_MS = FRAME_BYTES / 32;
/** Webhook JWTs older (or newer) than this are refused. */
const SKEW_S = 300;

const b64url = (v: Buffer | string) => Buffer.from(v).toString("base64url");
const digits = (n: string) => n.replace(/^\+/, "");
const num = (v: unknown) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export type VonageOptions = {
  applicationId: string;
  privateKey: string;
  signatureSecret: string;
  /** Number ownership is checked only when both are given (the legacy account API). */
  apiKey?: string;
  apiSecret?: string;
  api?: string;
  fetch?: typeof fetch;
};

/** The RS256 JWT Vonage's Voice API takes as a bearer token. */
export function vonageJwt(applicationId: string, privateKey: string, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const head = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ application_id: applicationId, iat, jti: randomUUID(), exp: iat + 900 }))}`;
  // Keys pasted into a one-line field carry literal "\n".
  const sig = createSign("RSA-SHA256").update(head).sign(privateKey.replace(/\\n/g, "\n"));
  return `${head}.${b64url(sig)}`;
}

export function vonageProvider(o: VonageOptions): TelephonyProvider {
  const api = o.api ?? "https://api.nexmo.com";
  const http = o.fetch ?? fetch;

  const request = async <T>(method: "POST" | "PUT" | "GET", path: string, body?: object): Promise<T> => {
    let res: Response;
    try {
      res = await http(`${api}${path}`, {
        method,
        headers: { authorization: `Bearer ${vonageJwt(o.applicationId, o.privateKey)}`, ...(body && { "content-type": "application/json" }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new TelephonyError("Vonage could not be reached", { cause: err });
    }
    const data = (await res.json().catch(() => ({}))) as T & { title?: string; detail?: string };
    if (!res.ok) throw new TelephonyError(`Vonage answered ${res.status}: ${data.detail ?? data.title ?? "unknown error"}`, { cause: { status: res.status } });
    return data;
  };

  /** Per stream: audio not yet a whole frame, frames and marks waiting to go out, and the clock they are paced on. */
  type Stream = { last: number; rest: Buffer; queue: (Buffer | string)[]; io?: Parameters<NonNullable<TelephonyProvider["attach"]>>[1]; timer?: NodeJS.Timeout; t0: number; sent: number };
  const streams = new Map<string, Stream>();
  const stateOf = (id: string) => {
    let s = streams.get(id);
    if (!s) streams.set(id, (s = { last: 0, rest: Buffer.alloc(0), queue: [], t0: 0, sent: 0 }));
    return s;
  };

  /** Sends every frame whose time has come (by the wall clock, so a late tick catches up) and fires marks behind them. */
  const tick = (s: Stream) => {
    if (!s.io) return;
    const marks = () => {
      while (typeof s.queue[0] === "string") s.io?.emit({ type: "mark", name: s.queue.shift() as string });
    };
    marks();
    while (s.queue.length > 0 && s.t0 + s.sent * FRAME_MS <= Date.now()) {
      s.io.send(s.queue.shift() as Buffer);
      s.sent++;
      marks();
    }
    if (s.queue.length === 0 && s.timer) {
      clearInterval(s.timer);
      s.timer = undefined;
    }
  };
  const start = (s: Stream) => {
    if (s.timer || !s.io || s.queue.length === 0) return;
    s.t0 = Date.now();
    s.sent = 0;
    s.timer = setInterval(() => tick(s), 5);
    tick(s);
  };

  const ncco = (actions: object[]) => JSON.stringify(actions);

  return {
    name: "vonage",
    markupType: "application/json",

    // Vonage signs every webhook with a JWT: HS256 over the signature secret, and `payload_hash`, the SHA-256 of the body.
    verifyWebhook({ rawBody, headers }) {
      const header = headers.authorization;
      const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "") : "";
      const [h, p, sig, extra] = token.split(".");
      if (!h || !p || !sig || extra !== undefined) return false;
      try {
        const head = JSON.parse(Buffer.from(h, "base64url").toString()) as { alg?: string };
        if (head.alg !== "HS256") return false;
        if (!same(Buffer.from(sig, "base64url"), createHmac("sha256", o.signatureSecret).update(`${h}.${p}`).digest())) return false;
        const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as { iat?: number; exp?: number; payload_hash?: string };
        const now = Date.now() / 1000;
        if (typeof claims.iat !== "number" || Math.abs(now - claims.iat) > SKEW_S) return false;
        if (typeof claims.exp === "number" && claims.exp < now) return false;
        const hash = createHash("sha256").update(rawBody).digest("hex");
        return typeof claims.payload_hash === "string" ? same(Buffer.from(claims.payload_hash.toLowerCase()), Buffer.from(hash)) : rawBody === "";
      } catch {
        return false;
      }
    },

    inboundOf: (params) => ({ providerCallId: params.uuid ?? "", from: params.from ? `+${digits(params.from)}` : "", to: params.to ? `+${digits(params.to)}` : "" }),

    connectToStream: (streamUrl, parameters) =>
      ncco([{ action: "connect", endpoint: [{ type: "websocket", uri: streamUrl, "content-type": "audio/l16;rate=16000", headers: parameters }] }]),

    sayAndHangUp: (message) => ncco([{ action: "talk", text: message }]),

    statusOf: (params) => ({ providerCallId: params.uuid ?? "", status: STATUS[(params.status ?? "").toLowerCase()] ?? null, durationSec: num(params.duration) }),

    // Only the leg's final status is a result: started, ringing and answered say the dial is still going.
    dialResultOf(params) {
      const status = (params.status ?? "").toLowerCase();
      if (status === "started" || status === "ringing" || status === "answered") return null;
      return { status: DIAL[status] ?? "FAILED", talkSec: num(params.duration) };
    },

    hangUp: "[]",
    startsWithoutCallId: true,

    async placeCall({ to, from, answerUrl, statusCallbackUrl, timeLimitSec }) {
      if (!answerUrl) throw new TelephonyError("Vonage needs an answer URL to place a call");
      const sent = await request<{ uuid?: string }>("POST", "/v1/calls", {
        to: [{ type: "phone", number: digits(to) }],
        from: { type: "phone", number: digits(from) },
        answer_url: [answerUrl],
        answer_method: "POST",
        event_url: [statusCallbackUrl],
        event_method: "POST",
        length_timer: Math.min(Math.max(timeLimitSec, 30), 7200),
      });
      if (!sent.uuid) throw new TelephonyError("Vonage accepted the call but returned no id");
      return { providerCallId: sent.uuid };
    },

    // record before connect: split "conversation" with 2 channels puts each leg on its own channel. onAnswer runs the
    // whisper's NCCO on the dialed leg before it joins.
    bridgeMarkup: ({ to, notice, actionUrl, recordingUrl, whisperUrl, timeoutSec }) =>
      ncco([
        { action: "talk", text: notice },
        { action: "record", split: "conversation", channels: 2, format: "wav", eventUrl: [recordingUrl], eventMethod: "POST" },
        {
          action: "connect",
          eventType: "synchronous",
          timeout: timeoutSec,
          endpoint: [{ type: "phone", number: digits(to), onAnswer: { url: whisperUrl, method: "POST" } }],
          eventUrl: [actionUrl],
          eventMethod: "POST",
        },
      ]),
    whisperMarkup: (notice) => ncco([{ action: "talk", text: notice }]),
    bridgeRecordingOf: (params) => (params.recording_url && params.recording_uuid ? { recordingId: params.recording_uuid, url: params.recording_url } : null),

    async placeBridge({ from, first, answerUrl, statusCallbackUrl, timeLimitSec }) {
      const sent = await request<{ uuid?: string }>("POST", "/v1/calls", {
        to: [{ type: "phone", number: digits(first) }],
        from: { type: "phone", number: digits(from) },
        answer_url: [answerUrl],
        answer_method: "POST",
        event_url: [statusCallbackUrl],
        event_method: "POST",
        length_timer: Math.min(Math.max(timeLimitSec, 30), 7200),
      });
      if (!sent.uuid) throw new TelephonyError("Vonage accepted the call but returned no id");
      return { providerCallId: sent.uuid };
    },

    fetchRecording: (url) => downloadRecording(url, { http, auth: `Bearer ${vonageJwt(o.applicationId, o.privateKey)}`, hosts: ["nexmo.com", "vonage.com"], name: "Vonage" }),

    async endCall(providerCallId) {
      if (providerCallId) await request("PUT", `/v1/calls/${encodeURIComponent(providerCallId)}`, { action: "hangup" });
    },

    async transferCall(providerCallId, to, actionUrl) {
      await request("PUT", `/v1/calls/${encodeURIComponent(providerCallId)}`, {
        action: "transfer",
        destination: { type: "ncco", ncco: [{ action: "connect", eventType: "synchronous", timeout: 25, endpoint: [{ type: "phone", number: digits(to) }], eventUrl: [actionUrl] }] },
      });
    },

    // shortcut: numbers are linked to the Vonage application, and the application's answer and event URLs set, in
    // Vonage's dashboard (shown on the connection); the app has no per-number URL API. We only check ownership, and
    // only when the account's API key and secret are given.
    async configureNumber(number) {
      const msisdn = digits(number);
      if (o.apiKey && o.apiSecret) {
        const qs = new URLSearchParams({ api_key: o.apiKey, api_secret: o.apiSecret, pattern: msisdn, search_pattern: "1" });
        let res: Response;
        try {
          res = await http(`https://rest.nexmo.com/account/numbers?${qs}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
        } catch (err) {
          throw new TelephonyError("Vonage could not be reached", { cause: err });
        }
        const body = (await res.json().catch(() => ({}))) as { numbers?: { msisdn?: string }[] };
        if (!res.ok) throw new TelephonyError(`Vonage answered ${res.status} when listing numbers`);
        if (!body.numbers?.some((n) => n.msisdn === msisdn)) throw new TelephonyError(`${number} is not a number in this Vonage account`);
      }
      return { providerNumberId: msisdn };
    },

    parseMedia(message, binary): MediaEvent {
      // Binary: 20 ms of 16 kHz linear PCM from the caller.
      if (binary) return { type: "audio", audio: fromPcm(downsample(binary)) };
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(message);
      } catch {
        return { type: "other" };
      }
      if (m.event !== "websocket:connected") return { type: "other" };
      // Our connect headers come back as the other string fields of the first message.
      const parameters = Object.fromEntries(Object.entries(m).filter(([k, v]) => k !== "event" && k !== "content-type" && typeof v === "string")) as Record<string, string>;
      return { type: "start", streamId: parameters.callId ?? "", providerCallId: "", parameters };
    },

    // Audio, marks and clears for a stream that is not attached (not yet, or already ended) are dropped, so a late
    // reply after the call ended leaves no state behind.
    audioMessage(streamId, audio) {
      const s = streams.get(streamId);
      if (!s || audio.length === 0) return [];
      const pcm = toPcm(audio);
      s.rest = Buffer.concat([s.rest, upsample(pcm, s.last)]);
      s.last = pcm.readInt16LE(pcm.length - 2);
      const whole = s.rest.length - (s.rest.length % FRAME_BYTES);
      for (let i = 0; i < whole; i += FRAME_BYTES) s.queue.push(s.rest.subarray(i, i + FRAME_BYTES));
      s.rest = Buffer.from(s.rest.subarray(whole));
      start(s);
      return [];
    },

    /** A sentence ended: what is left goes out padded with silence to a whole frame, then the mark. */
    markMessage(streamId, name) {
      const s = streams.get(streamId);
      if (!s) return [];
      if (s.rest.length > 0) {
        s.queue.push(Buffer.concat([s.rest, Buffer.alloc(FRAME_BYTES - s.rest.length)]));
        s.rest = Buffer.alloc(0);
      }
      s.queue.push(name);
      start(s);
      return [];
    },

    clearMessage(streamId) {
      const s = streams.get(streamId);
      if (!s) return [];
      s.queue = [];
      s.rest = Buffer.alloc(0);
      return [];
    },

    attach(streamId, io) {
      const s = stateOf(streamId);
      s.io = io;
      start(s);
      return () => {
        clearInterval(s.timer);
        streams.delete(streamId);
      };
    },
  } satisfies TelephonyProvider;
}
