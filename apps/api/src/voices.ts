// Voice cloning on ElevenLabs: clones a workspace's employees can speak with.
import multipart from "@fastify/multipart";
import { prisma } from "@workforce/database";
import { CONSENT_TEXT, VOICE_CLONE_MAX_BYTES, VOICE_CLONE_MAX_FILES, VOICE_PREVIEW_TEXT, voiceCloneFieldsSchema, type UsageLimiter, type VoiceCloneInfo } from "@workforce/shared";
import { elevenLabsProvider, elevenLabsVoices } from "@workforce/tts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import type { ProviderService } from "./providers/service.ts";
import { wavFromMuLaw } from "./voice/recording.ts";

const params = z.object({ workspaceId: z.string().min(1) });
const cloneParams = params.extend({ voiceId: z.string().min(1) });
const PROVIDER_TIMEOUT_MS = 60_000;

const toInfo = (c: { id: string; name: string; connectionId: string | null; providerVoiceId: string; createdAt: Date }): VoiceCloneInfo => ({
  id: c.id,
  name: c.name,
  provider: "elevenlabs",
  connectionId: c.connectionId,
  providerVoiceId: c.providerVoiceId,
  createdAt: c.createdAt.toISOString(),
});

export function voiceCloneRoutes(
  app: FastifyInstance,
  authenticate: Authenticate,
  deps: { providers: ProviderService; planLimits: UsageLimiter; /** ELEVENLABS_API_KEY */ platformKey: string | null; fetch?: typeof fetch },
) {
  const { admin, inWorkspace } = guards(authenticate);
  const { providers, planLimits } = deps;

  /** The ElevenLabs key a clone was (or would be) made on: the connection's, else the platform's. */
  const keyOf = async (organizationId: string, connectionId: string | null) => {
    if (!connectionId) {
      if (!deps.platformKey) throw httpError(503, "Voice cloning is not configured on this server");
      return deps.platformKey;
    }
    const row = await prisma.providerConnection.findFirst({ where: { id: connectionId, organizationId } });
    if (!row) throw httpError(409, "The ElevenLabs connection this voice was made on was deleted");
    return providers.conn(row).credentials.apiKey ?? "";
  };

  const find = async (workspaceId: string, organizationId: string, voiceId: string) => {
    const clone = await prisma.voiceClone.findFirst({ where: { id: voiceId, ...within({ organizationId, workspaceId }) } });
    if (!clone) throw httpError(404, "Voice not found");
    return clone;
  };

  app.get("/workspaces/:workspaceId/voices", async (req): Promise<VoiceCloneInfo[]> => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    return (await prisma.voiceClone.findMany({ where: within(scope), orderBy: { createdAt: "desc" } })).map(toInfo);
  });

  void app.register(async (upload) => {
    await upload.register(multipart, { limits: { files: VOICE_CLONE_MAX_FILES + 1, fileSize: VOICE_CLONE_MAX_BYTES + 1, fields: 5 } });
    upload.post("/workspaces/:workspaceId/voices", async (req, reply) => {
      const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
      const fields: Record<string, string> = {};
      const files: { name: string; type: string; data: Buffer }[] = [];
      let total = 0;
      for await (const part of req.parts()) {
        if (part.type === "field") {
          fields[part.fieldname] = String(part.value);
          if (part.fieldname === "name" || part.fieldname === "consent") voiceCloneFieldsSchema.shape[part.fieldname].parse(fields[part.fieldname]);
          continue;
        }
        if (!part.mimetype.startsWith("audio/")) throw httpError(400, "Upload audio files only");
        if (files.length >= VOICE_CLONE_MAX_FILES) throw httpError(400, `Upload at most ${VOICE_CLONE_MAX_FILES} audio samples`);
        // Counted as it arrives, so an oversized upload stops at the limit instead of filling memory.
        const chunks: Buffer[] = [];
        for await (const chunk of part.file as AsyncIterable<Buffer>) {
          total += chunk.length;
          if (total > VOICE_CLONE_MAX_BYTES) throw httpError(413, "Samples can be at most 10 MB in total");
          chunks.push(chunk);
        }
        files.push({ name: part.filename || "sample", type: part.mimetype, data: Buffer.concat(chunks) });
      }
      const { name } = voiceCloneFieldsSchema.parse(fields);
      if (files.length === 0) throw httpError(400, "Upload at least one audio sample");

      const own = await providers.defaultOf(scope.organizationId, "tts");
      const connectionId = own?.providerId === "elevenlabs" ? own.id : null;
      const apiKey = await keyOf(scope.organizationId, connectionId);
      if (!connectionId) {
        const refused = await planLimits(scope.organizationId, ["voiceClones"]);
        if (refused) throw httpError(402, refused);
      }
      let voiceId: string;
      try {
        ({ voiceId } = await elevenLabsVoices({ apiKey, fetch: deps.fetch }).clone({ name, files }));
      } catch (err) {
        req.log.error({ err }, "Cloning a voice failed");
        throw httpError(502, err instanceof Error ? err.message : "ElevenLabs could not clone the voice");
      }
      const clone = await prisma.voiceClone.create({
        data: { ...within(scope), name, connectionId, providerVoiceId: voiceId, consentText: CONSENT_TEXT, consentBy: scope.userId, createdBy: scope.userId },
      });
      return reply.code(201).send(toInfo(clone));
    });
  });

  app.post("/workspaces/:workspaceId/voices/:voiceId/preview", async (req, reply) => {
    const { workspaceId, voiceId } = cloneParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const clone = await find(scope.workspaceId, scope.organizationId, voiceId);
    const tts = elevenLabsProvider({ apiKey: await keyOf(scope.organizationId, clone.connectionId), voiceId: clone.providerVoiceId, fetch: deps.fetch });
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of tts.synthesize(VOICE_PREVIEW_TEXT, { language: "en", signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) })) chunks.push(chunk);
    } catch (err) {
      req.log.error({ err }, "Previewing a voice failed");
      throw httpError(502, err instanceof Error ? err.message : "ElevenLabs could not make the preview");
    }
    return reply.type("audio/wav").send(wavFromMuLaw(Buffer.concat(chunks)));
  });

  app.delete("/workspaces/:workspaceId/voices/:voiceId", async (req, reply) => {
    const { workspaceId, voiceId } = cloneParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const clone = await find(scope.workspaceId, scope.organizationId, voiceId);
    // A clone whose connection was deleted cannot be removed at ElevenLabs from here; the row still goes.
    const orphaned = clone.connectionId && !(await prisma.providerConnection.findFirst({ where: { id: clone.connectionId, organizationId: scope.organizationId }, select: { id: true } }));
    if (!orphaned) {
      const apiKey = await keyOf(scope.organizationId, clone.connectionId);
      try {
        await elevenLabsVoices({ apiKey, fetch: deps.fetch }).remove(clone.providerVoiceId);
      } catch (err) {
        req.log.error({ err }, "Removing a voice failed");
        throw httpError(502, err instanceof Error ? err.message : "ElevenLabs could not remove the voice");
      }
    }
    await prisma.$transaction(async (tx) => {
      // Employees and workflows speaking with this voice fall back to their connection's own voice.
      const using = { ...within(scope), providerOverrides: { path: ["tts", "voice"], equals: clone.providerVoiceId } };
      const select = { id: true, providerOverrides: true };
      const withoutVoice = (overrides: unknown) => {
        const o = overrides as { tts: { voice?: string } };
        delete o.tts.voice;
        return o;
      };
      for (const e of await tx.aiEmployee.findMany({ where: using, select })) await tx.aiEmployee.update({ where: { id: e.id }, data: { providerOverrides: withoutVoice(e.providerOverrides) } });
      for (const w of await tx.workflow.findMany({ where: using, select })) await tx.workflow.update({ where: { id: w.id }, data: { providerOverrides: withoutVoice(w.providerOverrides) } });
      await tx.voiceClone.deleteMany({ where: { id: clone.id, ...within(scope) } });
    });
    return reply.code(204).send();
  });
}
