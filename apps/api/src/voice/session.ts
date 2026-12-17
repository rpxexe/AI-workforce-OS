// One live phone call. The voice channel has no brain of its own: every caller turn goes through
// `runTurn`, exactly like test chat, with the same employee, knowledge, memory and tools.
//
//   phone audio -> STT -> caller turn -> runTurn (LLM, tools) -> text -> Speaker (TTS) -> phone
import { createHmac, timingSafeEqual } from "node:crypto";
import { runTurn, type HandoffNotice, type HeldNotice, type SavedNotice } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { prisma, type Prisma } from "@workforce/database";
import type { MemoryService } from "@workforce/memory";
import { isoOf, LANGUAGES, renderTemplate, variablesFrom, type CallEventType, type UsageLimiter } from "@workforce/shared";
import type { STTEvent, STTProvider, STTStream } from "@workforce/stt";
import type { MediaEvent, Outgoing, TelephonyProvider } from "@workforce/telephony";
import { ENDED_STATUSES } from "@workforce/telephony";
import { toolRegistry, type ToolExecutor } from "@workforce/tools";
import type { TTSProvider } from "@workforce/tts";
import type { FastifyBaseLogger } from "fastify";
import type { WebSocket } from "ws";
import { recordMessage } from "../channels/service.ts";
import { configOf } from "../employees.ts";
import { assignConversation, returnToAi } from "../inbox.ts";
import { dtmfTones, DTMF_DIGITS, gateNoise, NoiseMeter, officeTone, PacedMixer, ringTone, roomTone } from "./ambient.ts";
import type { CallBus, CallCommand, CallEvent } from "./bus.ts";
import { BACKCHANNEL_PHRASES, Fillers, whenLate } from "./fillers.ts";
import { CallRecorder, type RecordingInput } from "./recording.ts";
import { Speaker } from "./speaker.ts";

export type VoiceLimits = {
  /** Silence before "Are you still there?", and again before hanging up. */
  idleMs: number;
  /** Calls are ended after this long. */
  maxCallMs: number;
  /** A reply with nothing from the model this long is abandoned and apologised for (default 8 s): dead air otherwise. */
  replyWaitMs?: number;
};

export type SessionDeps = {
  telephony: TelephonyProvider;
  /** The telephony connection the stream's URL names (null: the platform's account); it must be the call's. */
  connectionId: string | null;
  /** Speech for this call, resolved per call: workflow, employee, organization default, platform (Phase 14). */
  speech: (scope: { organizationId: string; workspaceId: string; employeeId: string; workflowId: string | null }) => Promise<{ stt: STTProvider | null; tts: TTSProvider | null }>;
  /** A provider bound to a route (tenant and task): the model router. */
  provider: (route: Route) => AIProvider;
  embedder: () => EmbeddingProvider;
  /** Customer memory for a tenant; extraction runs on the tenant's "memory" model. */
  memory: (scope: { organizationId: string; workspaceId: string }) => MemoryService;
  tools: ToolExecutor;
  timeoutMs: number;
  onHandoff?: (notice: HandoffNotice) => void;
  onHeld?: (notice: HeldNotice) => void;
  onSaved?: (notice: SavedNotice) => void;
  planLimits?: UsageLimiter;
  /** Where the provider reaches us (no trailing slash): the transfer result webhook is built from it. */
  publicUrl: string;
  secret: string;
  /** Streams that arrive with no webhook first (Exotel): finds or creates the call a start event names. */
  admit?: (event: Extract<MediaEvent, { type: "start" }>) => Promise<{ callId: string; token: string }>;
  limits: VoiceLimits;
  log: FastifyBaseLogger;
  /** Stores a call's recording, for employees that record calls. Without it nothing is recorded. */
  recordings?: (input: RecordingInput) => Promise<void>;
  /** Commands for this call (voicemail detection results, from the provider's webhook on any instance). */
  bus: CallBus;
  /** Told once when the call has ended with its length; the caller decides whether it is billed here (browser calls only). */
  onEnded?: (call: { id: string; organizationId: string; workspaceId: string; employeeId: string; workflowId: string | null; provider: string }, durationSec: number) => void;
};

/** How long a voicemail message waits for the provider to say the machine's greeting ended. */
const BEEP_WAIT_MS = 30_000;
/** How long a call placed with machine detection stays silent waiting to know who answered; then it goes on as with a person. */
const HOLD_MS = 35_000;
/** How long a browser call handed to a person waits for them to take over before it ends. */
const WEB_HANDOFF_WAIT_MS = 60_000;
/** A monitor's `watch` (sent every 10 s) keeps the call publishing lines and audio this long. */
const WATCH_MS = 25_000;
/** Monitors get each side's audio in batches this long. */
const TAP_MS = 100;
/** How long the model may take to write a silence prompt before the fixed one is said instead. */
const AI_IDLE_WAIT_MS = 1500;
/** Transcript lines the model sees when it writes a silence prompt. */
const AI_IDLE_CONTEXT_LINES = 6;
/** Digits the caller presses are one turn once no other digit comes for this long. */
const DTMF_TURN_MS = 1500;
/** A listening sound ("mm-hmm") plays once the caller has talked this long without a break... */
const BACKCHANNEL_AFTER_MS = 4000;
/** ...and at most once in this long. */
const BACKCHANNEL_GAP_MS = 6000;
/** A call keeps at most this many timeline events (a 2-hour call has far fewer). */
const MAX_EVENTS = 3000;
/** What a call-screening assistant says (Google Call Screen, iPhone Live Voicemail, carrier screeners). */
const SCREENER = /screening service|call screen|(state|say) (your|the) name|record your name|reason (for|you'?re) (your )?call|why you('re| are) calling|who('s| is) calling|google assistant|live voicemail|(an?|the) (automated|virtual) assistant/i;

// shortcut: fixed lines exist in English, Hindi and Hinglish; other languages hear English until they get their own
const LINES_EN = {
  apology: "Sorry, I had trouble with that. Could you say it again?",
  stillThere: "Are you still there?",
  idleGoodbye: "I haven't heard anything for a while, so I'll end the call now. Goodbye.",
  timeLimit: "We've reached the time limit for this call. Goodbye.",
  cannotHear: "Sorry, I'm having trouble hearing you right now. Please call again later.",
  // Handoff lines sound like a person passing the phone, not a phone menu.
  withPerson: "Got it. My colleague will call you back shortly, okay? Thank you!",
  waitForPerson: "Sure, just a moment… my colleague will join you right now, please stay with me.",
  connecting: "Sure, one moment… let me pass you to my colleague, they'll help you from here.",
  transferFailed: "Sorry, looks like my colleague is busy right now. They'll call you back shortly, okay? Thank you.",
  recorded: "This call is recorded.",
  screener: "Hi, this is {name}, calling about your enquiry. I'll hold while you connect me.",
};
const LINES_BY_LANGUAGE: Record<string, typeof LINES_EN> = {
  hi: {
    apology: "माफ़ कीजिए, मुझे समझने में दिक्कत हुई। क्या आप दोबारा बोल सकते हैं?",
    stillThere: "क्या आप लाइन पर हैं?",
    idleGoodbye: "काफ़ी देर से कुछ सुनाई नहीं दिया, इसलिए कॉल समाप्त की जा रही है। नमस्ते।",
    timeLimit: "इस कॉल का समय पूरा हो गया है। नमस्ते।",
    cannotHear: "माफ़ कीजिए, अभी मुझे आपकी आवाज़ ठीक से सुनाई नहीं दे रही। कृपया थोड़ी देर बाद फिर कॉल करें।",
    withPerson: "ठीक है जी, मेरे साथी आपको थोड़ी देर में वापस कॉल करेंगे। धन्यवाद!",
    waitForPerson: "जी, बस एक मिनट… मेरे साथी अभी आपसे बात करेंगे, लाइन पर बने रहिए।",
    connecting: "जी, बस एक मिनट… आपकी बात मेरे साथी से करवाते हैं, वो आगे आपकी मदद करेंगे।",
    transferFailed: "माफ़ कीजिए, मेरे साथी अभी व्यस्त हैं। वो आपको थोड़ी देर में वापस कॉल करेंगे। धन्यवाद।",
    recorded: "यह कॉल रिकॉर्ड की जा रही है।",
    screener: "नमस्ते, यह {name} है। आपकी पूछताछ के बारे में कॉल है, कृपया जोड़ दीजिए।",
  },
  "hi-en": {
    apology: "Sorry, mujhe samajhne mein dikkat hui. Kya aap dobara bol sakte hain?",
    stillThere: "Kya aap line par hain?",
    idleGoodbye: "Kaafi der se kuch sunai nahi diya, isliye call end ki ja rahi hai. Thank you.",
    timeLimit: "Is call ka time limit pura ho gaya hai. Thank you.",
    cannotHear: "Sorry, abhi aapki awaaz theek se nahi aa rahi. Please thodi der baad phir call kijiye.",
    withPerson: "Theek hai ji, mere colleague aapko thodi der mein call back karenge. Thank you!",
    waitForPerson: "Haan ji, bas ek minute… mere colleague abhi aapse baat karenge, line par rahiye.",
    connecting: "Haan ji, ek minute… aapki baat mere colleague se karwate hain, woh aage help karenge.",
    transferFailed: "Sorry ji, abhi mere colleague busy hain. Woh aapko thodi der mein call back karenge. Thank you.",
    recorded: "Yeh call record ki ja rahi hai.",
    screener: "Hello, yeh {name} hai. Aapki enquiry ke baare mein call hai, please connect kar dijiye.",
  },
};

/** The stream token proves a media stream belongs to a call we set up (Twilio does not sign the socket). */
/** The recording notice in a language (bridge calls play it to both people). */
export const recordingNotice = (language: string) => (LINES_BY_LANGUAGE[language] ?? LINES_EN).recorded;

export const streamToken = (secret: string, callId: string) => createHmac("sha256", secret).update(`stream:${callId}`).digest("hex");

const tokenValid = (secret: string, callId: string, token: string) => {
  const expected = Buffer.from(streamToken(secret, callId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

const joined = (...parts: string[]) => parts.filter(Boolean).join(" ");

/** The background loop a call plays, or null for none. "custom" without an uploaded loop plays nothing. */
function ambientLoop(ambient: string, uploaded: Uint8Array | null): Buffer | null {
  if (ambient === "room") return roomTone(10);
  if (ambient === "office") return officeTone(20);
  if (ambient === "custom" && uploaded?.length) return Buffer.from(uploaded);
  return null;
}

/** A greeting's {{variables}} from the call's lead details and variables; unknown ones are left out, not read aloud. */
export function greetingText(greeting: string, ...sources: unknown[]) {
  const values: Record<string, string | number | boolean> = {};
  for (const source of sources)
    if (source && typeof source === "object")
      for (const [k, v] of Object.entries(source)) if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") values[k] = v;
  return renderTemplate(greeting, values).replace(/\{\{[^}]*\}\}/g, "").replace(/\s+([,.!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

/** Names worth listening for in the employee's knowledge: capitalised words or phrases used mid-sentence at least twice. */
export function knowledgeTermsOf(texts: string[], max = 20) {
  const counts = new Map<string, number>();
  for (const text of texts)
    for (const m of text.matchAll(/(?<![.!?:]\s|^|\n)\b(\p{Lu}[\p{L}\d]{2,}(?: \p{Lu}[\p{L}\d]+){0,2})/gu)) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
  return [...counts].filter(([t, n]) => n >= 2 && t.length <= 50).sort((a, b) => b[1] - a[1]).slice(0, max).map(([t]) => t);
}

export function runCallSession(socket: WebSocket, deps: SessionDeps) {
  const { telephony, log } = deps;
  let live: Awaited<ReturnType<typeof startCall>> | undefined;
  let stopped = false;

  socket.on("message", (data, isBinary) => {
    // Only Vonage sends binary frames (caller audio); the rest is text.
    const event = isBinary ? telephony.parseMedia("", data as Buffer) : telephony.parseMedia(data.toString());
    if (event.type === "start") {
      startCall(event, socket, deps).then(
        (call) => {
          live = call;
          if (stopped) void call.finish();
        },
        (err: unknown) => {
          log.error({ err }, "Call stream could not start");
          // Closing the stream makes the provider play the fallback message and hang up.
          socket.close();
        },
      );
    } else if (event.type === "stop") {
      stopped = true;
      void live?.finish();
    } else live?.handle(event);
  });
  socket.on("close", () => {
    stopped = true;
    void live?.finish();
  });
  socket.on("error", (err) => log.warn({ err }, "Call stream socket error"));
}

async function startCall(event: Extract<MediaEvent, { type: "start" }>, socket: WebSocket, deps: SessionDeps) {
  const { telephony, log } = deps;
  const parameters = !event.parameters.callId && deps.admit ? await deps.admit(event) : event.parameters;
  const callId = parameters.callId ?? "";
  if (!tokenValid(deps.secret, callId, parameters.token ?? "")) throw new Error("Invalid stream token");

  const call = await prisma.call.findUnique({
    where: { id: callId },
    include: {
      employee: {
        include: {
          knowledgeSources: { select: { sourceId: true } },
          tools: { select: { tool: true, config: true } },
          ambientAudio: { select: { audio: true } },
        },
      },
    },
  });
  if (!call) throw new Error(`Call ${callId} not found`);
  // A token is bound to its call, and the call to its provider: a browser call's token cannot open a phone stream route.
  if (call.provider !== telephony.name) throw new Error("Stream came in on another provider");
  // Providers whose start event carries no call id (Vonage) are admitted by the signed token alone.
  if (!telephony.startsWithoutCallId && call.providerCallId && call.providerCallId !== event.providerCallId) throw new Error("Stream belongs to another call");
  if ((call.connectionId ?? null) !== deps.connectionId) throw new Error("Stream came in on another phone connection");
  // The version that was live when the call came in.
  const version = await prisma.aiEmployeeVersion.findUnique({
    where: { employeeId_number: { employeeId: call.employeeId, number: call.employeeVersion } },
  });
  if (!version) throw new Error("The call's employee version is missing");

  const employee = configOf(version);
  const settings = employee.calls;
  /** The language the call is in now: the employee's, until the caller switches (languageSwitch). */
  let language = employee.language;
  const lines = () => LINES_BY_LANGUAGE[language] ?? LINES_EN;
  /** Languages the caller may switch to; empty when the employee stays in its own. */
  const switchable = settings.languageSwitch === "fixed" || settings.languages.length === 0 ? [] : [employee.language, ...settings.languages.filter((l) => l !== employee.language)];
  let languageDecided = false;
  const scope = { organizationId: call.organizationId, workspaceId: call.workspaceId };
  // Phone calls have their own task, so an organization can route them to a fast model.
  const overrides = { employeeId: call.employeeId, workflowId: call.workflowId };
  const provider = deps.provider({ ...scope, ...overrides, task: "voice" });
  const { stt: listener, tts } = await deps.speech({ ...scope, ...overrides });
  // Closing the stream makes the provider play its fallback line and hang up.
  if (!listener?.open || !tts) throw new Error("No live speech recognition or speech synthesis is configured for this call");
  const sourceIds = call.employee.knowledgeSources.map((k) => k.sourceId);
  const knowledge = sourceIds.length > 0 ? { embedder: deps.embedder(), sourceIds } : undefined;
  const specs = toolRegistry.specs(call.employee.tools.map((t) => t.tool), Object.fromEntries(call.employee.tools.map((t) => [t.tool, t.config])));
  const tools = specs.length > 0 ? { executor: deps.tools, specs } : undefined;
  const memory = deps.memory(scope);
  const keyterms = [...settings.keyterms];
  if (settings.knowledgeTerms && sourceIds.length > 0) {
    const chunks = await prisma.knowledgeChunk.findMany({ where: { sourceId: { in: sourceIds } }, select: { content: true }, take: 300 });
    for (const term of knowledgeTermsOf(chunks.map((c) => c.content))) if (keyterms.length < 70 && !keyterms.includes(term)) keyterms.push(term);
  }

  const answeredAt = call.answeredAt ?? new Date();
  const started = {
    status: "IN_PROGRESS" as const,
    streamId: event.streamId,
    answeredAt,
    providerCallId: call.providerCallId ?? event.providerCallId,
  };
  // The token is not a session: a replayed start must not reopen an ended call. Browser streams are admitted exactly once.
  const startable = telephony.name === "web" ? { status: "RINGING" as const } : { status: { notIn: [...ENDED_STATUSES] } };
  const { count } = await prisma.call.updateMany({ where: { id: call.id, ...startable }, data: started });
  if (count === 0) throw new Error("Call already started or ended");
  const providerCallId = call.providerCallId ?? event.providerCallId;
  const offset = () => Date.now() - answeredAt.getTime();
  /** The call's event timeline (F2), written in one insert when the call ends. */
  const events: { type: CallEventType; offsetMs: number; data?: Prisma.InputJsonObject }[] = [];
  const note = (type: CallEventType, data?: Prisma.InputJsonObject, at = offset()) => {
    if (events.length < MAX_EVENTS) events.push({ type, offsetMs: Math.max(0, Math.round(at)), ...(data && { data }) });
  };
  const noise = new NoiseMeter();
  /** Where an employee line goes in the transcript: when the caller started hearing it, not when it was asked for. */
  const heardFrom = (speaker: Speaker, asked: number) => (speaker.firstAudioAt === null ? asked : speaker.firstAudioAt - answeredAt.getTime());

  const send = (messages: Outgoing) => {
    for (const message of [messages].flat()) if (message?.length &&  socket.readyState === socket.OPEN) socket.send(message);
  };
  // Providers that pace audio and emit marks themselves (Vonage) send and report through the session; attached before
  // the first audio so none is dropped, and detached when the call ends.
  const detach = telephony.attach?.(event.streamId, { send, emit: (e) => session.handle(e) });
  /** Until when a monitor is watching: lines, audio and state are published only while one is. */
  let watchedUntil = 0;
  const watched = () => Date.now() < watchedUntil;
  const publish = (event: CallEvent) => {
    if (watched()) deps.bus.publish(call.id, event);
  };
  const tap = { caller: [] as Buffer[], employee: [] as Buffer[] };
  let tapTimer: NodeJS.Timeout | undefined;
  /** Audio for monitors, batched per side. */
  const listenIn = (side: "caller" | "employee", chunk: Buffer) => {
    if (!watched()) return;
    tap[side].push(chunk);
    tapTimer ??= setTimeout(() => {
      tapTimer = undefined;
      for (const s of ["caller", "employee"] as const) {
        if (tap[s].length) publish({ type: "audio", side: s, audio: Buffer.concat(tap[s]).toString("base64") });
        tap[s] = [];
      }
    }, TAP_MS);
  };
  // Both sides of the call, when the employee records calls; what the caller hears is exactly what is kept.
  const recorder = call.employee.recordCalls && deps.recordings ? new CallRecorder(deps.limits.maxCallMs) : null;
  // The one place the employee's audio leaves the session, after any ambient is mixed in: recordings keep what the caller heard.
  const phone = {
    audio: (chunk: Buffer) => {
      recorder?.employeeAudio(chunk);
      listenIn("employee", chunk);
      send(telephony.audioMessage(event.streamId, chunk));
    },
    mark: (name: string) => send(telephony.markMessage(event.streamId, name)),
    clear: () => {
      recorder?.cut();
      send(telephony.clearMessage(event.streamId));
    },
  };
  const loop = ambientLoop(employee.calls.ambient, call.employee.ambientAudio?.audio ?? null);
  /** Starts when the employee first speaks, so a machine being detected (the voicemail hold) hears nothing at all. */
  let mixer: PacedMixer | undefined;
  const out = loop
    ? {
        audio: (chunk: Buffer) => {
          if (!finished) (mixer ??= new PacedMixer(phone, loop, employee.calls.ambientVolume)).audio(chunk);
        },
        mark: (name: string) => (mixer ? mixer.mark(name) : phone.mark(name)),
        clear: () => (mixer ? mixer.clear() : phone.clear()),
      }
    : phone;
  const speakers = new Set<Speaker>();
  const style = { speed: settings.voiceSpeed, ...(settings.expressiveness !== "voice" && { expressiveness: settings.expressiveness }) };
  const newSpeaker = () => {
    const speaker = new Speaker(tts, language, out, (err) => log.warn({ err, callId }, "Speech synthesis failed"), style);
    speakers.add(speaker);
    void speaker.played.then(() => speakers.delete(speaker));
    return speaker;
  };
  /** The last transcript lines, for silence prompts the model writes. */
  const recent: string[] = [];
  const line = (speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT", text: string, offsetMs: number, interrupted = false) => {
    if (!text) return;
    recent.push(`${speaker === "CUSTOMER" ? "Caller" : "You"}: ${text}`);
    if (recent.length > AI_IDLE_CONTEXT_LINES) recent.shift();
    publish({ type: "line", speaker, text, offsetMs });
    // Browser calls show the transcript live; phones have no screen.
    if (telephony.name === "web") send(JSON.stringify({ event: "line", speaker, text }));
    prisma.callTranscript
      .create({ data: { callId: call.id, speaker, text, offsetMs, interrupted } })
      .catch((err: unknown) => log.error({ err, callId }, "Saving a transcript line failed"));
  };

  // Each exchange also goes to the channel message log, like messages on every other channel.
  const callerNumber = call.direction === "INBOUND" ? call.from : call.to;
  const ourNumber = call.direction === "INBOUND" ? call.to : call.from;
  const logTurn = (heard: string, reply: string | null, error: string | null, latencyMs: number) => {
    const base = { ...scope, employeeId: call.employeeId, channel: "voice", customerId: call.customerId, conversationId };
    void recordMessage(log, {
      ...base,
      direction: "INBOUND",
      // No reply and no error: people have the conversation, the employee stayed silent.
      status: error ? "FAILED" : reply === null ? "HELD" : "ANSWERED",
      error,
      from: callerNumber,
      to: ourNumber,
      text: heard,
    });
    if (reply !== null)
      void recordMessage(log, { ...base, direction: "OUTBOUND", status: "SENT", from: ourNumber, to: callerNumber, text: reply, attempts: 1, latencyMs });
  };

  let conversationId = call.conversationId ?? undefined;
  /** The reply being written, if any. `saved` once runTurn stored the exchange. */
  let turn: { abort: AbortController; userText: string; saved: boolean } | undefined;
  /** What the caller said in a turn that was cut off before it was saved; prepended to the next. */
  let carried = "";
  let finished = false;
  /** A machine answered: the caller's speech is no longer replied to. */
  let voicemail = false;
  /** Whether a caller turn was saved: from then on the call is a conversation and detection results are ignored. */
  let turnSaved = false;
  /** Ends the wait for a machine's greeting to finish. */
  let beepDone: (() => void) | undefined;
  /** Placed with machine detection: say nothing (no greeting, no reply) until the provider says who answered. */
  let holding = call.machineDetection;
  let holdTimer: NodeJS.Timeout | undefined;
  let idleStage = 0;
  let idleTimer: NodeJS.Timeout | undefined;
  /** A person took the call over from a monitor: the employee stays quiet until it is handed back. */
  let person: "browser" | "phone" | null = null;
  /** The monitor holding the call; only its audio and hand_back count. */
  let supervisor: string | undefined;
  /** Hands a browser takeover back when its monitor stops watching (a closed laptop, a crashed instance). */
  let supervisorTimer: NodeJS.Timeout | undefined;
  /** The supervisor's speech, in a browser takeover: their turns are the transcript's AGENT lines. */
  let supervisorStt: STTStream | undefined;

  const speaking = () => [...speakers].some((s) => s.active);
  // `?? 0`: versions saved before these two settings existed have a listening object without them.
  const minConfidence = settings.listening.confidence ?? 0;
  const minSpeechMs = settings.listening.minSpeechMs ?? 0;
  /** When the caller's current stretch of speech started (first partial since their last turn). */
  let speechSince: number | null = null;
  const fillers = settings.fillers ? new Fillers(tts, style) : null;
  fillers?.warm(language);
  const listeningSounds = settings.backchannel ? new Fillers(tts, style, BACKCHANNEL_PHRASES) : null;
  listeningSounds?.warm(language);
  /** When the last listening sound played. */
  let lastBackchannel = 0;
  /** The reply saved to the conversation that is playing (or last played). */
  let lastReply: Speaker | undefined;
  /** What the caller heard of a saved reply they cut off; the next turn tells the model. */
  let cutOff: string | undefined;
  /** The greeting while it plays; the caller cannot talk over it when welcomeInterruptible is off. */
  let greeting: Speaker | undefined;
  const greetingLocked = () => !settings.welcomeInterruptible && !!greeting?.active;
  /** Digits pressed and not yet sent as a turn. */
  let digits = "";
  let digitsTimer: NodeJS.Timeout | undefined;
  /** Times the employee introduced itself to a call screener (at most twice). */
  let screened = 0;

  /** Says a fixed line (greeting, prompts) and records it. */
  const speakLine = async (text: string, isGreeting = false) => {
    const speaker = newSpeaker();
    if (isGreeting) greeting = speaker;
    const at = offset();
    speaker.push(text);
    speaker.end();
    await speaker.played;
    line("EMPLOYEE", speaker.spoken, heardFrom(speaker, at), speaker.interrupted);
  };

  const hangUp = () => {
    if (telephony.hangsUpByClosingStream) return socket.close();
    if (!providerCallId) return;
    telephony.endCall(providerCallId).catch((err: unknown) => log.error({ err, callId }, "Hanging up failed"));
  };

  // Live transfer: after a handoff the provider dials the employee's transfer number, which ends this stream.
  // How the dial ends comes to POST /voice/<provider>/transfer (routes.ts), which also plays the fallback.
  // Browser calls have no phone leg: a person takes over in the browser instead (they stay connected, see handOver).
  const web = telephony.name === "web";
  const transferTo = web ? undefined : employee.escalation.transferNumber;
  let transferred = false;
  /** Browser call handed to a person: the employee stays quiet and the call waits for them up to WEB_HANDOFF_WAIT_MS. */
  let waitingForPerson = false;
  let personTimer: NodeJS.Timeout | undefined;
  /** Hands the caller to a person; without a transfer number, or if the provider refuses, hangs up for a callback. */
  const handOver = async (to = transferTo) => {
    if (web) {
      waitingForPerson = true;
      clearTimeout(idleTimer);
      // Nobody took over: tell the caller someone will follow up, then hang up.
      personTimer = setTimeout(() => void speakLine(lines().withPerson).then(hangUp), WEB_HANDOFF_WAIT_MS);
      return;
    }
    if (!to || !providerCallId) return hangUp();
    const handoff = conversationId ? await prisma.handoff.findFirst({ where: { conversationId, endedAt: null }, select: { id: true } }) : null;
    // The audit row exists before the provider is asked, so every attempt is on record.
    const attempt = await prisma.callTransfer.create({
      data: { ...scope, callId: call.id, conversationId, handoffId: handoff?.id, to },
      select: { id: true },
    });
    log.info({ callId, transferId: attempt.id }, "Transferring the call");
    note("transfer", { to });
    // Set first: the provider may close our stream before its API call returns, and finish() must not end the call.
    transferred = true;
    try {
      await telephony.transferCall(providerCallId, to, `${deps.publicUrl}/voice/${telephony.name}${deps.connectionId ? `/c/${deps.connectionId}` : ""}/transfer?transferId=${attempt.id}`);
    } catch (err) {
      transferred = false;
      log.error({ err, callId, transferId: attempt.id }, "Transferring the call failed");
      await prisma.callTransfer
        .update({ where: { id: attempt.id }, data: { status: "FAILED", error: err instanceof Error ? err.message : String(err), endedAt: new Date() } })
        .catch((e: unknown) => log.error({ err: e, callId }, "Recording a failed transfer failed"));
      await speakLine(lines().transferFailed);
      hangUp();
    }
  };

  const waitForCaller = () => {
    clearTimeout(idleTimer);
    // Idle prompts are paused while a person has the call.
    if (finished || voicemail || person) return;
    const prompts = settings.idleMessages.length > 0 ? settings.idleMessages : [lines().stillThere];
    idleTimer = setTimeout(() => {
      if (turn || speaking()) return waitForCaller();
      idleStage++;
      note("silence", { stage: idleStage, ai: settings.idleMode === "ai" && idleStage <= prompts.length });
      const stage = idleStage;
      if (idleStage <= prompts.length)
        void idlePrompt(prompts[idleStage - 1]!).then((text) => {
          // The caller spoke while the prompt was being written: it is not said.
          if (finished || idleStage !== stage || turn) return;
          return speakLine(text).then(waitForCaller);
        });
      else void speakLine(lines().idleGoodbye).then(hangUp);
    }, (idleStage < prompts.length ? settings.silencePromptSec : settings.silenceHangUpSec) * 1000);
  };
  /** The silence prompt: written by the model from the conversation (idleMode "ai"), else `fixed`. Never waits more than AI_IDLE_WAIT_MS. */
  const idlePrompt = async (fixed: string) => {
    if (settings.idleMode !== "ai" || recent.length === 0) return fixed;
    const tongue = language === "hi-en" ? "Hinglish (Hindi and English mixed, in Roman letters)" : (LANGUAGES[language as keyof typeof LANGUAGES] ?? "English");
    let text = "";
    try {
      for await (const event of provider.stream({
        system: `You are ${employee.name}, ${employee.role}, on a phone call. The caller has gone quiet. Write one short, warm line (under 15 words) to check they are still there, tied to what you were just discussing. Write it in ${tongue}, as a person would say it. Only the line: no quotes, no notes.`,
        messages: [{ role: "user", content: recent.join("\n") }],
        signal: AbortSignal.timeout(AI_IDLE_WAIT_MS),
      }))
        if (event.type === "text") text += event.text;
    } catch {
      return fixed;
    }
    const said = text.trim().replace(/^["'“]+|["'”]+$/g, "");
    return said && said.length <= 200 ? said : fixed;
  };
  const heardCaller = () => {
    idleStage = 0;
    clearTimeout(idleTimer);
  };

  /** The caller talks over the employee: stop speaking, and drop a reply not yet saved. */
  const interrupt = () => {
    if (lastReply?.active) cutOff = lastReply.heardText;
    if (turn) {
      if (!turn.saved) carried = joined(carried, turn.userText);
      turn.abort.abort();
      turn = undefined;
    }
    for (const speaker of speakers) speaker.interrupt();
  };

  const respond = async (heard: string) => {
    interrupt();
    heardCaller();
    const userText = joined(carried, heard);
    carried = "";
    const interruptedReply = cutOff;
    cutOff = undefined;
    line("CUSTOMER", heard, offset());
    note("stt_final", { chars: heard.length });

    const current = { abort: new AbortController(), userText, saved: false };
    turn = current;
    const speaker = newSpeaker();
    const at = offset();
    const turnStarted = Date.now();
    let replyText = "";
    let firstToken = false;
    // A late reply gets a cached "One moment." first; the reply's own audio follows it in the same queue.
    const cancelFiller = fillers
      ? whenLate(
          () => turn === current && speaker.firstAudioAt === null && !speaker.interrupted,
          () => {
            const clip = fillers.next(language);
            if (!clip) return;
            out.audio(clip.audio);
            note("filler", { text: clip.text });
          },
        )
      : undefined;
    // After a handoff the call is transferred to a person, or the employee hangs up and a person calls back.
    let handedOff = false;
    let endCall = false;
    for await (const result of runTurn({
      provider,
      ...scope,
      employeeId: call.employeeId,
      userId: "voice",
      employee: language === employee.language ? employee : { ...employee, language },
      employeeVersion: call.employeeVersion,
      conversationId,
      knowledge,
      customer: call.customerId
        ? { id: call.customerId, memory, onError: (err) => log.error({ err, callId }, "Updating customer memory failed") }
        : undefined,
      tools,
      channel: "voice",
      callId: call.id,
      // One spoken line in the call's language: "one moment, let me pass you to my colleague".
      handoffMessage: transferTo ? lines().connecting : web ? lines().waitForPerson : lines().withPerson,
      userMessage: userText,
      // The call's lead details and dial-time variables fill the instructions' {{variables}}, as they do the greeting.
      ...(callVariables && { variables: callVariables }),
      interruptedReply,
      timeoutMs: deps.timeoutMs,
      // A model that never starts answering (unreachable, queued) would leave the caller in silence: a failed turn, with the apology.
      firstReplyMs: deps.limits.replyWaitMs ?? 8000,
      signal: current.abort.signal,
      onHandoff: deps.onHandoff,
      onHeld: deps.onHeld,
      onSaved: deps.onSaved,
      // Spend was checked when the call started: a wallet that runs out lets the call finish.
      planLimits: deps.planLimits && ((org, keys, adding) => deps.planLimits!(org, keys.filter((k) => k !== "aiUsageUsd"), adding)),
    })) {
      if (result.type === "text") {
        if (!firstToken) {
          firstToken = true;
          note("llm_first_token", { ms: Date.now() - turnStarted });
        }
        speaker.push(result.text);
        replyText += result.text;
      } else if (result.type === "held") {
        current.saved = true;
        turnSaved = true;
        handedOff = true;
        logTurn(userText, null, null, Date.now() - turnStarted);
        speaker.push(transferTo ? lines().connecting : web ? lines().waitForPerson : lines().withPerson);
      } else if (result.type === "done") {
        current.saved = true;
        lastReply = speaker;
        turnSaved = true;
        endCall = !!result.endCall;
        // The handoff line was already said as part of the reply (handoffMessage).
        if (result.handoff) handedOff = true;
        if (!conversationId) {
          conversationId = result.conversation.id;
          await prisma.call.update({ where: { id: call.id }, data: { conversationId } });
        }
        logTurn(userText, replyText, null, Date.now() - turnStarted);
      } else if (result.type === "tool" && result.status !== "running") {
        note("tool_call", { tool: result.tool, status: result.status });
        // The employee presses keys in a phone menu: touch tones go out after what it has said so far.
        const keys = (result.input as { digits?: unknown } | undefined)?.digits;
        if (result.tool === "send_dtmf" && result.status === "SUCCEEDED" && typeof keys === "string" && DTMF_DIGITS.test(keys)) {
          out.audio(dtmfTones(keys));
          note("dtmf", { digits: keys, direction: "out" });
        }
      } else if (result.type === "error") {
        log.error({ err: result.cause, kind: result.kind, callId }, "Voice turn failed");
        logTurn(userText, null, result.message, Date.now() - turnStarted);
        speaker.push(` ${lines().apology}`);
      }
    }
    if (turn === current) turn = undefined;
    speaker.end();
    await speaker.played;
    cancelFiller?.();
    if (speaker.firstAudioAt !== null) note("tts_first_audio", { ms: speaker.firstAudioAt - turnStarted }, speaker.firstAudioAt - answeredAt.getTime());
    line("EMPLOYEE", speaker.spoken, heardFrom(speaker, at), speaker.interrupted);
    // The employee said goodbye in this reply: hang up once it has been heard.
    if (endCall && !handedOff && !speaker.interrupted) return hangUp();
    if (handedOff && !speaker.interrupted) return handOver();
    if (!turn && !speaking()) waitForCaller();
  };

  const onSpeech = (e: STTEvent) => {
    if (finished || voicemail || waitingForPerson) return;
    // A person has the call: the caller is transcribed and logged, never answered by the employee.
    if (person) {
      if (e.type === "turn") {
        heardCaller();
        line("CUSTOMER", e.text, offset());
        logTurn(e.text, null, null, 0);
      } else if (e.type === "partial") heardCaller();
      else log.warn({ err: e.error, callId }, "Speech recognition failed while a person has the call");
      return;
    }
    // Waiting to know who answered: what is said is kept, and becomes part of the first turn if a person answered.
    if (holding && e.type !== "error") {
      if (e.type === "turn") {
        line("CUSTOMER", e.text, offset());
        carried = joined(carried, e.text);
      }
      return;
    }
    // Speech the recognizer is unsure of (a TV, people nearby) is ignored when the employee asks for it.
    const unsure = e.type !== "error" && e.confidence !== undefined && e.confidence < minConfidence;
    if (e.type === "partial") {
      if (unsure) return;
      heardCaller();
      speechSince ??= Date.now();
      // Enough real words for long enough, not noise, while the employee is talking or thinking: barge-in.
      const words = e.text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
      const long = Date.now() - speechSince >= minSpeechMs;
      if (words >= settings.listening.minWordsToInterrupt && long && (turn || speaking()) && !greetingLocked()) {
        note("barge_in", { words });
        interrupt();
      } else if (listeningSounds && !turn && !speaking() && Date.now() - speechSince >= BACKCHANNEL_AFTER_MS && Date.now() - lastBackchannel >= BACKCHANNEL_GAP_MS) {
        // The caller has been talking a while: a short "mm-hmm", like a person listening. Not a turn, not in the transcript.
        const clip = listeningSounds.next(language);
        if (clip) {
          lastBackchannel = Date.now();
          out.audio(clip.audio);
          note("backchannel", { text: clip.text });
        }
      }
    } else if (e.type === "turn") {
      speechSince = null;
      if (unsure) {
        note("ignored_speech", { confidence: Math.round(e.confidence! * 100) / 100, chars: e.text.length });
        return;
      }
      followLanguage(e.language);
      if (screener(e.text)) return;
      const reply = () => respond(e.text).catch((err: unknown) => log.error({ err, callId }, "Voice turn crashed"));
      // Said over a greeting that cannot be interrupted: answered once it has been heard.
      if (greetingLocked()) void greeting!.played.then(reply);
      else void reply();
    } else {
      log.error({ err: e.error, callId }, "Speech recognition failed");
      void speakLine(lines().cannotHear).then(hangUp);
    }
  };

  /** The caller speaks another of the employee's languages: lines, speech and replies follow (once, or every turn). */
  const followLanguage = (heard?: string) => {
    if (!heard || switchable.length === 0 || languageDecided) return;
    if (settings.languageSwitch === "first_turn") languageDecided = true;
    const match = switchable.find((l) => l === heard) ?? switchable.find((l) => isoOf(l) === isoOf(heard));
    if (!match || match === language) return;
    language = match;
    note("language", { language });
    fillers?.warm(language);
    listeningSounds?.warm(language);
  };

  /** An outbound call answered by a call-screening assistant: say who is calling, without asking the model, and wait. */
  const screener = (text: string) => {
    if (call.direction !== "OUTBOUND" || !settings.screener.enabled || turnSaved || screened >= 2 || !SCREENER.test(text)) return false;
    screened++;
    interrupt();
    heardCaller();
    line("CUSTOMER", text, offset());
    note("screener", { text: text.slice(0, 200) });
    void speakLine((settings.screener.message || lines().screener).replaceAll("{name}", employee.name)).then(waitForCaller);
    return true;
  };

  const endAs = (endReason: string) =>
    prisma.call.update({ where: { id: call.id }, data: { endReason } }).catch((err: unknown) => log.error({ err, callId }, "Saving why the call ended failed"));

  const welcome = greetingText(call.greeting, call.context, (call.postCall as { variables?: unknown } | null)?.variables);
  const fromCall = variablesFrom(call.context, (call.postCall as { variables?: unknown } | null)?.variables);
  const callVariables = Object.keys(fromCall).length > 0 ? fromCall : undefined;
  /** A recorded call says so first. */
  const greet = () =>
    void speakLine(recorder ? joined(welcome, lines().recorded) : welcome, true).then(() => {
      if (!turn && !speaking()) waitForCaller();
    });
  /** Ends the wait to know who answered; false if it had already ended. */
  const endHold = () => {
    if (!holding) return false;
    holding = false;
    clearTimeout(holdTimer);
    return true;
  };

  /** A machine answered before the caller's first saved turn: hang up, or leave the employee's message once the greeting ends. */
  const onAnsweredBy = async (cmd: Extract<CallCommand, { type: "answered_by" }>) => {
    if (finished) return;
    if (cmd.result !== "machine") return endHold() ? greet() : undefined;
    if (voicemail) return cmd.beepDone ? beepDone?.() : undefined;
    const { action, message } = employee.calls.voicemail;
    // The safety net: once a turn was saved this is a conversation, whatever the provider says.
    if (action === "continue" || turnSaved) return endHold() ? greet() : undefined;
    endHold();
    voicemail = true;
    note("voicemail", { action });
    clearTimeout(idleTimer);
    interrupt();
    carried = "";
    if (action === "hang_up") {
      await endAs("voicemail");
      return hangUp();
    }
    if (!cmd.beepDone) {
      let timer: NodeJS.Timeout | undefined;
      await new Promise<void>((resolve) => {
        beepDone = resolve;
        timer = setTimeout(resolve, BEEP_WAIT_MS);
      });
      clearTimeout(timer);
      if (finished) return;
    }
    await speakLine(message.replaceAll("{name}", employee.name));
    await endAs("message_left");
    hangUp();
  };

  const onSupervisorSpeech = (e: STTEvent) => {
    if (e.type === "turn" && e.text) {
      line("AGENT", e.text, offset());
      const base = { ...scope, employeeId: call.employeeId, channel: "voice", customerId: call.customerId, conversationId };
      void recordMessage(log, { ...base, direction: "OUTBOUND", status: "SENT", from: ourNumber, to: callerNumber, text: e.text, attempts: 1 });
    } else if (e.type === "error") log.warn({ err: e.error, callId }, "The supervisor's speech recognition failed");
  };
  /** A monitor takes the call: in their browser (they talk through it), or on a phone the call is transferred to. */
  const takeOver = async (cmd: Extract<CallCommand, { type: "take_over" }>) => {
    if (finished || transferred) return;
    const refuse = (state: "taken" | "transfer_unavailable") => publish({ type: "state", state, monitor: cmd.monitor });
    if (person) return refuse("taken");
    // Exotel and browser calls have no transfer to a number, and a call with no provider id cannot be transferred.
    if (cmd.mode === "phone" && (web || telephony.name === "exotel" || !providerCallId)) return refuse("transfer_unavailable");
    person = cmd.mode;
    supervisor = cmd.monitor;
    endHold();
    interrupt();
    clearTimeout(idleTimer);
    publish({ type: "state", state: "supervisor", monitor: cmd.monitor, mode: cmd.mode });
    if (cmd.mode === "phone") {
      await handOver(cmd.to);
      // The provider refused: handOver told the caller and hung up; nobody holds the call.
      if (!transferred) {
        person = null;
        supervisor = undefined;
        publish({ type: "state", state: "ai" });
      }
      return;
    }
    stillWatching(cmd.monitor);
    // A browser call waiting for a person after a handoff: this is the person, so it no longer ends at the wait's end.
    waitingForPerson = false;
    clearTimeout(personTimer);
    try {
      supervisorStt = listener.open?.({ language: employee.language, keyterms, endpointingMs: settings.listening.endpointingMs, onEvent: onSupervisorSpeech });
    } catch (err) {
      log.error({ err, callId }, "The supervisor's speech recognition could not start");
    }
    if (!conversationId) return;
    // As the inbox's take-over: from the AI (a new handoff), or from people who already have it.
    const where = { id: conversationId, ...scope };
    const reason = "Taken over on a live call";
    if (!(await assignConversation(where, false, cmd.by, true, reason))) await assignConversation(where, true, cmd.by, true, reason);
  };
  const handBack = async (monitor: string) => {
    if (person !== "browser" || monitor !== supervisor || finished) return;
    person = null;
    supervisor = undefined;
    clearTimeout(supervisorTimer);
    supervisorStt?.close();
    supervisorStt = undefined;
    if (conversationId) await returnToAi({ id: conversationId, ...scope });
    publish({ type: "state", state: "ai" });
    waitForCaller();
  };
  /** The supervisor's monitor is alive: a browser takeover lapses WATCH_MS after its last watch. */
  const stillWatching = (monitor: string) => {
    if (person !== "browser" || monitor !== supervisor) return;
    clearTimeout(supervisorTimer);
    supervisorTimer = setTimeout(() => {
      log.warn({ callId }, "The supervisor stopped watching: the call goes back to the AI");
      handBack(monitor).catch((err: unknown) => log.error({ err, callId }, "Handing the call back failed"));
    }, WATCH_MS);
  };
  const unsubscribe = deps.bus.onCommand(call.id, (cmd) => {
    if (cmd.type === "answered_by") onAnsweredBy(cmd).catch((err: unknown) => log.error({ err, callId }, "Handling voicemail failed"));
    else if (cmd.type === "watch") {
      watchedUntil = Date.now() + WATCH_MS;
      stillWatching(cmd.monitor);
    } else if (cmd.type === "take_over") takeOver(cmd).catch((err: unknown) => log.error({ err, callId }, "Taking the call over failed"));
    else if (cmd.type === "hand_back") handBack(cmd.monitor).catch((err: unknown) => log.error({ err, callId }, "Handing the call back failed"));
    else if (cmd.type === "supervisor_audio" && person === "browser" && cmd.monitor === supervisor && !finished) {
      const audio = Buffer.from(cmd.audio, "base64");
      out.audio(audio);
      supervisorStt?.send(audio);
    }
  });

  let stt: STTStream | undefined;
  try {
    stt = listener.open({
      language: employee.language,
      keyterms,
      endpointingMs: settings.listening.endpointingMs,
      ...(minConfidence > 0 && { vadThreshold: minConfidence }),
      ...(minSpeechMs > 0 && { minSpeechMs }),
      ...(switchable.length > 1 && { languages: switchable }),
      onEvent: onSpeech,
    });
  } catch (err) {
    log.error({ err, callId }, "Speech recognition could not start");
    void speakLine(lines().cannotHear).then(hangUp);
  }
  const maxTimer = setTimeout(() => void speakLine(lines().timeLimit).then(hangUp), Math.min(settings.maxCallMinutes * 60_000, deps.limits.maxCallMs));
  // Inbound callers hear a ring before the greeting; queued ahead of it, and cut like any audio if they talk.
  if (!holding && call.direction === "INBOUND" && settings.ringSeconds > 0 && !web) out.audio(ringTone(settings.ringSeconds));
  if (!holding) greet();
  else {
    holdTimer = setTimeout(() => endHold() && greet(), HOLD_MS);
    // A result that came before this session subscribed. Its beep is unknown: a message waits for a later result or 30 s.
    void prisma.call
      .findUnique({ where: { id: call.id }, select: { answeredBy: true } })
      .then((now) => {
        const result = now?.answeredBy;
        if (result === "human" || result === "machine" || result === "unknown") return onAnsweredBy({ type: "answered_by", result, beepDone: false });
      })
      .catch((err: unknown) => log.error({ err, callId }, "Reading who answered failed"));
  }

  /** A key the caller pressed: the keys become one turn ("Pressed 1 2") once no other comes for DTMF_TURN_MS. */
  const pressed = (digit: string) => {
    if (!settings.keypad || finished || voicemail || waitingForPerson || holding || person) return;
    heardCaller();
    note("dtmf", { digit, direction: "in" });
    digits += digit;
    clearTimeout(digitsTimer);
    digitsTimer = setTimeout(() => {
      const keys = digits;
      digits = "";
      if (finished || person) return;
      respond(`(Pressed ${keys.split("").join(" ")})`).catch((err: unknown) => log.error({ err, callId }, "Voice turn crashed"));
    }, DTMF_TURN_MS);
  };

  const session = {
    handle(e: MediaEvent) {
      if (e.type === "audio") {
        recorder?.caller(e.audio);
        listenIn("caller", e.audio);
        noise.add(e.audio);
        stt?.send(settings.noiseReduction ? gateNoise(e.audio, noise.level()) : e.audio);
      }
      else if (e.type === "mark") for (const speaker of speakers) speaker.heard(e.name);
      else if (e.type === "dtmf" && /^[0-9*#A-D]$/.test(e.digit)) pressed(e.digit);
    },

    /** The call ended (hang-up or stream closed). Runs once. */
    async finish() {
      if (finished) return;
      finished = true;
      unsubscribe();
      beepDone?.();
      clearTimeout(holdTimer);
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      clearTimeout(personTimer);
      clearTimeout(tapTimer);
      clearTimeout(supervisorTimer);
      clearTimeout(digitsTimer);
      detach?.();
      stt?.close();
      supervisorStt?.close();
      publish({ type: "state", state: "ended" });
      interrupt();
      mixer?.stop();
      if (recorder && recorder.durationMs > 0)
        await deps.recordings!({ ...scope, callId: call.id, audio: recorder.mix(), durationMs: recorder.durationMs }).catch((err: unknown) =>
          log.error({ err, callId }, "Saving the call recording failed"),
        );
      const level = noise.level();
      if (level !== null) note("noise", { dbfs: level });
      // shortcut: the timeline is written once at the end, so an instance that crashes mid-call loses it; stream it if Phase D needs live events
      if (events.length > 0)
        await prisma.callEvent
          .createMany({ data: events.map((e) => ({ ...scope, callId: call.id, ...e })) })
          .catch((err: unknown) => log.error({ err, callId }, "Saving the call's event timeline failed"));
      // A transferred call goes on with the person; the provider's status callback records its end.
      if (transferred) return;
      try {
        const now = await prisma.call.findUnique({ where: { id: call.id }, select: { status: true, endedAt: true, durationSec: true } });
        if (!now) return;
        const durationSec = now.durationSec ?? Math.round(offset() / 1000);
        await prisma.call.update({
          where: { id: call.id },
          data: {
            // The provider's status callback may already have said how it ended.
            status: ENDED_STATUSES.includes(now.status) ? now.status : "COMPLETED",
            endedAt: now.endedAt ?? new Date(),
            durationSec,
          },
        });
        deps.onEnded?.({ id: call.id, organizationId: call.organizationId, workspaceId: call.workspaceId, employeeId: call.employeeId, workflowId: call.workflowId, provider: call.provider }, durationSec);
      } catch (err) {
        log.error({ err, callId }, "Recording the end of the call failed");
      }
    },
  };
  return session;
}
