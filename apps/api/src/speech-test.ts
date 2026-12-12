// Speech-to-text comparison: one recording through several of the organization's speech connections, timed and scored.
import { prisma } from "@workforce/database";
import {
  PROVIDER_CATALOG,
  SPEECH_TEST_MAX_BYTES,
  SPEECH_TEST_MAX_SECONDS,
  speechTestSchema,
  voiceCompareSchema,
  wordErrorRate,
  type SpeechTestResult,
  type VoiceCompareResult,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import type { ProviderService } from "./providers/service.ts";
import type { Counter } from "./shared.ts";
import { wavFromMuLaw } from "./voice/recording.ts";

const RUNS_PER_HOUR = 10;
const COMPARES_PER_HOUR = 20;
const HOUR_MS = 3_600_000;
const PROVIDER_TIMEOUT_MS = 60_000;
const params = z.object({ workspaceId: z.string().min(1) });
const TOO_LONG = "Use a recording of 2 minutes or less";

/** Seconds of audio in a PCM WAV file (from its header); null for other formats. */
function wavSeconds(audio: Buffer): number | null {
  if (audio.length < 44 || audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") return null;
  const bytesPerSecond = audio.readUInt32LE(28);
  return bytesPerSecond > 0 ? (audio.length - 44) / bytesPerSecond : null;
}

export function speechTestRoutes(app: FastifyInstance, authenticate: Authenticate, providers: ProviderService, count: Counter) {
  const { admin, inWorkspace } = guards(authenticate);

  // bodyLimit: a 4 MB file is about 5.4 MB of base64.
  app.post("/workspaces/:workspaceId/speech-test", { bodyLimit: 6 * 1024 * 1024 }, async (req): Promise<SpeechTestResult[]> => {
    const { workspaceId } = params.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = speechTestSchema.parse(req.body);

    let audio: Buffer;
    let mimeType: string;
    let seconds: number | null;
    if (body.callId) {
      const recording = await prisma.callRecording.findFirst({ where: { callId: body.callId, ...within(scope) } });
      if (!recording) throw httpError(404, "This call has no recording");
      const stored =
        recording.content ??
        (recording.storageConnectionId && recording.storageKey ? await (await providers.storageById(scope.organizationId, recording.storageConnectionId)).get(recording.storageKey) : null);
      if (!stored) throw httpError(404, "This call has no recording");
      const ours = recording.contentType === "audio/basic";
      audio = ours ? wavFromMuLaw(Buffer.from(stored)) : Buffer.from(stored);
      mimeType = ours ? "audio/wav" : recording.contentType;
      seconds = recording.durationMs / 1000;
    } else {
      audio = Buffer.from(body.audioBase64!, "base64");
      if (audio.length > SPEECH_TEST_MAX_BYTES) throw httpError(400, "Use a file of 4 MB or less");
      mimeType = body.mimeType ?? "audio/wav";
      seconds = wavSeconds(audio); // shortcut: other formats are limited by size only, add a decoder if long files get through
    }
    if (seconds !== null && seconds > SPEECH_TEST_MAX_SECONDS) throw httpError(400, TOO_LONG);

    const ids = [...new Set(body.providers)];
    const found = await Promise.all(ids.map((id) => providers.sttById({ ...within(scope) }, id, "speech_test")));
    if (found.some((f) => f === null)) throw httpError(400, "One of the speech connections is not available");
    const unable = found.filter((f) => !f!.stt.transcribe).map((f) => f!.label);
    if (unable.length > 0) throw httpError(400, `These cannot transcribe recordings: ${unable.join(", ")}`);

    const { count: used } = await count(`speechtest:${scope.workspaceId}`, HOUR_MS);
    if (used > RUNS_PER_HOUR) throw httpError(429, `At most ${RUNS_PER_HOUR} comparisons an hour in this workspace; try again later`);

    return Promise.all(
      found.map(async (f, i): Promise<SpeechTestResult> => {
        const { label, providerId, stt } = f!;
        const started = Date.now();
        const price = PROVIDER_CATALOG.find((p) => p.type === "stt" && p.id === providerId)?.pricePerMinuteUsd;
        try {
          const transcript = await stt.transcribe!(audio, { mimeType, language: body.language, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
          return {
            provider: ids[i]!,
            label,
            transcript,
            error: null,
            wer: body.reference?.trim() ? wordErrorRate(body.reference, transcript) : null,
            latencyMs: Date.now() - started,
            costUsd: price !== undefined && seconds !== null ? (seconds / 60) * price : null,
          };
        } catch (err) {
          return { provider: ids[i]!, label, transcript: null, error: err instanceof Error ? err.message.slice(0, 300) : "Failed", wer: null, latencyMs: Date.now() - started, costUsd: null };
        }
      }),
    );
  });

  // Voices side by side: the same line from up to 3 voices, timed to the first audio (what a caller waits for).
  app.post("/workspaces/:workspaceId/voice-compare", async (req): Promise<VoiceCompareResult[]> => {
    const { workspaceId } = params.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = voiceCompareSchema.parse(req.body);
    const found = await Promise.all(body.voices.map((v) => providers.ttsById({ ...within(scope) }, v.connectionId, v.voice || undefined, "voice_compare")));
    if (found.some((f) => f === null)) throw httpError(400, "One of the voice connections is not available");

    const { count: used } = await count(`voicecompare:${scope.workspaceId}`, HOUR_MS);
    if (used > COMPARES_PER_HOUR) throw httpError(429, `At most ${COMPARES_PER_HOUR} voice comparisons an hour in this workspace; try again later`);

    return Promise.all(
      found.map(async (f, i): Promise<VoiceCompareResult> => {
        const voice = body.voices[i]!.voice || null;
        const started = Date.now();
        let firstAudioMs: number | null = null;
        const chunks: Buffer[] = [];
        try {
          for await (const chunk of f!.tts.synthesize(body.text, { language: body.language, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS), speed: body.speed })) {
            firstAudioMs ??= Date.now() - started;
            chunks.push(chunk);
          }
          return { label: f!.label, voice, audioBase64: wavFromMuLaw(Buffer.concat(chunks)).toString("base64"), firstAudioMs, totalMs: Date.now() - started, error: null };
        } catch (err) {
          return { label: f!.label, voice, audioBase64: null, firstAudioMs, totalMs: Date.now() - started, error: err instanceof Error ? err.message.slice(0, 300) : "Failed" };
        }
      }),
    );
  });
}
