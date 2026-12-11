// One live phone call. The voice channel has no brain of its own: every caller turn goes through
// `runTurn`, exactly like test chat, with the same employee, knowledge, memory and tools.
//
//   phone audio -> STT -> caller turn -> runTurn (LLM, tools) -> text -> Speaker (TTS) -> phone
import { createHmac, timingSafeEqual } from "node:crypto";
import { runTurn, type HandoffNotice, type HeldNotice, type SavedNotice } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import type { MemoryService } from "@workforce/memory";
import type { UsageLimiter } from "@workforce/shared";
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
import { officeTone, PacedMixer, roomTone } from "./ambient.ts";
import type { CallBus, CallCommand, CallEvent } from "./bus.ts";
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

// shortcut: fixed lines exist in English, Hindi and Hinglish; other languages hear English until they get their own
const LINES_EN = {
  apology: "Sorry, I had trouble with that. Could you say it again?",
  stillThere: "Are you still there?",
  idleGoodbye: "I haven't heard anything for a while, so I'll end the call now. Goodbye.",
  timeLimit: "We've reached the time limit for this call. Goodbye.",
  cannotHear: "Sorry, I'm having trouble hearing you right now. Please call again later.",
  withPerson: "A member of our team is handling this now and will get back to you shortly. Goodbye.",
  waitForPerson: "I'm getting a member of our team for you. Please stay on the line.",
  connecting: "I'm connecting you now. Please hold.",
  transferFailed: "Sorry, I couldn't connect you. A member of our team will call you back shortly. Goodbye.",
  recorded: "This call is recorded.",
};
const LINES_BY_LANGUAGE: Record<string, typeof LINES_EN> = {
  hi: {
    apology: "माफ़ कीजिए, मुझे समझने में दिक्कत हुई। क्या आप दोबारा बोल सकते हैं?",
    stillThere: "क्या आप लाइन पर हैं?",
    idleGoodbye: "काफ़ी देर से कुछ सुनाई नहीं दिया, इसलिए कॉल समाप्त की जा रही है। नमस्ते।",
    timeLimit: "इस कॉल का समय पूरा हो गया है। नमस्ते।",
    cannotHear: "माफ़ कीजिए, अभी मुझे आपकी आवाज़ ठीक से सुनाई नहीं दे रही। कृपया थोड़ी देर बाद फिर कॉल करें।",
    withPerson: "हमारी टीम का एक सदस्य इसे देख रहा है और जल्द ही आपसे संपर्क करेगा। नमस्ते।",
    waitForPerson: "आपको हमारी टीम के एक सदस्य से जोड़ा जा रहा है। कृपया लाइन पर बने रहें।",
    connecting: "आपको अभी जोड़ा जा रहा है। कृपया लाइन पर बने रहें।",
    transferFailed: "माफ़ कीजिए, आपको जोड़ा नहीं जा सका। हमारी टीम का एक सदस्य जल्द ही आपको वापस कॉल करेगा। नमस्ते।",
    recorded: "यह कॉल रिकॉर्ड की जा रही है।",
  },
  "hi-en": {
    apology: "Sorry, mujhe samajhne mein dikkat hui. Kya aap dobara bol sakte hain?",
    stillThere: "Kya aap line par hain?",
    idleGoodbye: "Kaafi der se kuch sunai nahi diya, isliye call end ki ja rahi hai. Thank you.",
    timeLimit: "Is call ka time limit pura ho gaya hai. Thank you.",
    cannotHear: "Sorry, abhi aapki awaaz theek se nahi aa rahi. Please thodi der baad phir call kijiye.",
    withPerson: "Hamari team ka ek member ise dekh raha hai aur jaldi aapse contact karega. Thank you.",
    waitForPerson: "Aapko hamari team ke ek member se connect kiya ja raha hai. Please line par bane rahiye.",
    connecting: "Aapko abhi connect kiya ja raha hai. Please line par bane rahiye.",
    transferFailed: "Sorry, aapko connect nahi kiya ja saka. Hamari team ka ek member jaldi aapko call back karega. Thank you.",
    recorded: "Yeh call record ki ja rahi hai.",
  },
};

/** The stream token proves a media stream belongs to a call we set up (Twilio does not sign the socket). */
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
          tools: { select: { tool: true } },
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
  const LINES = LINES_BY_LANGUAGE[employee.language] ?? LINES_EN;
  const scope = { organizationId: call.organizationId, workspaceId: call.workspaceId };
  // Phone calls have their own task, so an organization can route them to a fast model.
  const overrides = { employeeId: call.employeeId, workflowId: call.workflowId };
  const provider = deps.provider({ ...scope, ...overrides, task: "voice" });
  const { stt: listener, tts } = await deps.speech({ ...scope, ...overrides });
  // Closing the stream makes the provider play its fallback line and hang up.
  if (!listener?.open || !tts) throw new Error("No live speech recognition or speech synthesis is configured for this call");
  const sourceIds = call.employee.knowledgeSources.map((k) => k.sourceId);
  const knowledge = sourceIds.length > 0 ? { embedder: deps.embedder(), sourceIds } : undefined;
  const specs = toolRegistry.specs(call.employee.tools.map((t) => t.tool));
  const tools = specs.length > 0 ? { executor: deps.tools, specs } : undefined;
  const memory = deps.memory(scope);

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
  const newSpeaker = () => {
    const speaker = new Speaker(tts, employee.language, out, (err) => log.warn({ err, callId }, "Speech synthesis failed"));
    speakers.add(speaker);
    void speaker.played.then(() => speakers.delete(speaker));
    return speaker;
  };
  const line = (speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT", text: string, offsetMs: number, interrupted = false) => {
    if (!text) return;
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

  /** Says a fixed line (greeting, prompts) and records it. */
  const speakLine = async (text: string) => {
    const speaker = newSpeaker();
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
      personTimer = setTimeout(() => void speakLine(LINES.withPerson).then(hangUp), WEB_HANDOFF_WAIT_MS);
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
      await speakLine(LINES.transferFailed);
      hangUp();
    }
  };

  const waitForCaller = () => {
    clearTimeout(idleTimer);
    // Idle prompts are paused while a person has the call.
    if (finished || voicemail || person) return;
    idleTimer = setTimeout(() => {
      if (turn || speaking()) return waitForCaller();
      idleStage++;
      if (idleStage === 1) void speakLine(LINES.stillThere).then(waitForCaller);
      else void speakLine(LINES.idleGoodbye).then(hangUp);
    }, (idleStage === 0 ? employee.calls.silencePromptSec : employee.calls.silenceHangUpSec) * 1000);
  };
  const heardCaller = () => {
    idleStage = 0;
    clearTimeout(idleTimer);
  };

  /** The caller talks over the employee: stop speaking, and drop a reply not yet saved. */
  const interrupt = () => {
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
    line("CUSTOMER", heard, offset());

    const current = { abort: new AbortController(), userText, saved: false };
    turn = current;
    const speaker = newSpeaker();
    const at = offset();
    const turnStarted = Date.now();
    let replyText = "";
    // After a handoff the call is transferred to a person, or the employee hangs up and a person calls back.
    let handedOff = false;
    let endCall = false;
    // A model that never answers (unreachable, queued) would leave the caller in silence: give up and apologise.
    // An aborted turn ends silently in runTurn, so the apology is said here.
    let stalled = false;
    const stall = setTimeout(() => {
      if (current.abort.signal.aborted) return;
      stalled = true;
      current.abort.abort();
    }, deps.limits.replyWaitMs ?? 8000);
    for await (const result of runTurn({
      provider,
      ...scope,
      employeeId: call.employeeId,
      userId: "voice",
      employee,
      employeeVersion: call.employeeVersion,
      conversationId,
      knowledge,
      customer: call.customerId
        ? { id: call.customerId, memory, onError: (err) => log.error({ err, callId }, "Updating customer memory failed") }
        : undefined,
      tools,
      channel: "voice",
      callId: call.id,
      userMessage: userText,
      timeoutMs: deps.timeoutMs,
      signal: current.abort.signal,
      onHandoff: deps.onHandoff,
      onHeld: deps.onHeld,
      onSaved: deps.onSaved,
      planLimits: deps.planLimits,
    })) {
      clearTimeout(stall); // the model answered (text, a tool, or a result): it is working
      if (result.type === "text") {
        speaker.push(result.text);
        replyText += result.text;
      } else if (result.type === "held") {
        current.saved = true;
        turnSaved = true;
        handedOff = true;
        logTurn(userText, null, null, Date.now() - turnStarted);
        speaker.push(transferTo ? LINES.connecting : web ? LINES.waitForPerson : LINES.withPerson);
      } else if (result.type === "done") {
        current.saved = true;
        turnSaved = true;
        endCall = !!result.endCall;
        if (result.handoff) {
          handedOff = true;
          if (transferTo) speaker.push(` ${LINES.connecting}`);
          else if (web) speaker.push(` ${LINES.waitForPerson}`);
        }
        if (!conversationId) {
          conversationId = result.conversation.id;
          await prisma.call.update({ where: { id: call.id }, data: { conversationId } });
        }
        logTurn(userText, replyText, null, Date.now() - turnStarted);
      } else if (result.type === "error") {
        log.error({ err: result.cause, kind: result.kind, callId }, "Voice turn failed");
        logTurn(userText, null, result.message, Date.now() - turnStarted);
        speaker.push(` ${LINES.apology}`);
      }
    }
    clearTimeout(stall);
    if (stalled) {
      log.error({ callId }, "Voice turn got no reply in time");
      logTurn(userText, null, "The reply took too long", Date.now() - turnStarted);
      speaker.push(LINES.apology);
    }
    if (turn === current) turn = undefined;
    speaker.end();
    await speaker.played;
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
    if (e.type === "partial") {
      heardCaller();
      // Real words, not noise, while the employee is talking or thinking: barge-in.
      if (/[\p{L}\p{N}]/u.test(e.text) && (turn || speaking())) interrupt();
    } else if (e.type === "turn") {
      respond(e.text).catch((err: unknown) => log.error({ err, callId }, "Voice turn crashed"));
    } else {
      log.error({ err: e.error, callId }, "Speech recognition failed");
      void speakLine(LINES.cannotHear).then(hangUp);
    }
  };

  const endAs = (endReason: string) =>
    prisma.call.update({ where: { id: call.id }, data: { endReason } }).catch((err: unknown) => log.error({ err, callId }, "Saving why the call ended failed"));

  /** A recorded call says so first. */
  const greet = () =>
    void speakLine(recorder ? joined(call.greeting, LINES.recorded) : call.greeting).then(() => {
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
      supervisorStt = listener.open?.({ language: employee.language, keyterms: employee.calls.keyterms, onEvent: onSupervisorSpeech });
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
    stt = listener.open({ language: employee.language, keyterms: employee.calls.keyterms, onEvent: onSpeech });
  } catch (err) {
    log.error({ err, callId }, "Speech recognition could not start");
    void speakLine(LINES.cannotHear).then(hangUp);
  }
  const maxTimer = setTimeout(() => void speakLine(LINES.timeLimit).then(hangUp), Math.min(employee.calls.maxCallMinutes * 60_000, deps.limits.maxCallMs));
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

  const session = {
    handle(e: MediaEvent) {
      if (e.type === "audio") {
        recorder?.caller(e.audio);
        listenIn("caller", e.audio);
        stt?.send(e.audio);
      }
      else if (e.type === "mark") for (const speaker of speakers) speaker.heard(e.name);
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
