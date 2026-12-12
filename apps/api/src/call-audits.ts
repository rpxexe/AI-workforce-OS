// Phase D: call audits. A recording made outside the platform (an upload, or an https link) is transcribed with the
// workspace's speech connection, split into agent and customer turns by the model, saved as a conversation on the
// "evaluation" channel (kept out of the inbox, analytics and billing like dataset runs) and graded by the
// workspace's evaluators, as any call is.
import { splitSpeakers } from "@workforce/agent-runtime";
import type { AIProvider, Route } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { createEvaluation, ensureDefaultEvaluators } from "@workforce/evaluation-worker";
import { CALL_AUDIT_MAX_BYTES, callAuditSchema, EVALUATION_CHANNEL, type CallAudit, type CallAuditStatus } from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import type { JobEvents } from "./jobs.ts";
import { employeeNames } from "./quality.ts";

const TRANSCRIBE_TIMEOUT_MS = 180_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** Audits started per workspace per hour: each one costs a transcription and model calls. */
const AUDITS_PER_HOUR = 30;

type Queue = <K extends "evaluation/requested" | "call-audit/run">(name: K, data: JobEvents[K]) => Promise<void>;
export type CallAuditDeps = {
  queue: Queue;
  provider: (route: Route) => AIProvider;
  stt: (scope: { organizationId: string; workspaceId: string }) => Promise<STTProvider | null>;
  fetch: typeof fetch;
  timeoutMs: number;
  log: FastifyBaseLogger;
};

/** Downloads a linked recording, refusing anything larger than an upload may be. */
async function download(fetchImpl: typeof fetch, url: string): Promise<{ audio: Buffer; mimeType: string }> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`The link answered HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > CALL_AUDIT_MAX_BYTES) throw new Error("The recording is larger than 10 MB");
  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length > CALL_AUDIT_MAX_BYTES) throw new Error("The recording is larger than 10 MB");
  return { audio, mimeType: res.headers.get("content-type")?.split(";")[0] ?? "audio/mpeg" };
}

export function callAuditService(deps: CallAuditDeps) {
  const set = (id: string, data: { status: CallAuditStatus } & Record<string, unknown>) => prisma.callAudit.update({ where: { id }, data });

  /** The call-audit/run job. Claimed once (pending to transcribing), so a retried job never runs it twice. */
  async function run(auditId: string) {
    const { count } = await prisma.callAudit.updateMany({ where: { id: auditId, status: "pending" }, data: { status: "transcribing" } });
    if (count === 0) return;
    const audit = await prisma.callAudit.findUniqueOrThrow({ where: { id: auditId } });
    const scope = { organizationId: audit.organizationId, workspaceId: audit.workspaceId };
    try {
      const file = audit.audio ? { audio: Buffer.from(audit.audio), mimeType: audit.mimeType ?? "audio/wav" } : await download(deps.fetch, audit.sourceUrl!);
      const stt = await deps.stt(scope);
      if (!stt?.transcribe) throw new Error("No speech connection of this workspace can transcribe recordings. Add Deepgram, AssemblyAI, OpenAI, Google or Azure under Settings.");
      const transcript = (await stt.transcribe(file.audio, { mimeType: file.mimeType, language: audit.language, signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS) })).trim();
      if (!transcript) throw new Error("Nothing was said in the recording, or it could not be heard");
      await set(audit.id, { status: "grading", transcript, audio: null });

      const turns = await splitSpeakers(deps.provider({ ...scope, task: "post_call", employeeId: audit.employeeId }), transcript, deps.timeoutMs);
      if (!turns.some((t) => t.speaker === "customer") || !turns.some((t) => t.speaker === "agent")) throw new Error("Could not tell the agent and the customer apart in the transcript");
      // One second apart, so the conversation reads in order. No employee version: the agent was not this platform's.
      const start = audit.createdAt.getTime();
      const conversation = await prisma.conversation.create({
        data: {
          ...scope,
          employeeId: audit.employeeId,
          channel: EVALUATION_CHANNEL,
          title: `Audit: ${audit.name}`.slice(0, 200),
          createdBy: audit.createdBy,
          messages: { create: turns.map((t, i) => ({ ...scope, role: t.speaker === "customer" ? ("USER" as const) : ("ASSISTANT" as const), content: t.text, createdAt: new Date(start + i * 1000) })) },
        },
      });
      await ensureDefaultEvaluators(scope);
      const evaluation = await createEvaluation({ scope, conversationId: conversation.id, trigger: "manual", requestedBy: audit.createdBy });
      if (!evaluation) throw new Error("The conversation could not be graded");
      await deps.queue("evaluation/requested", { evaluationId: evaluation.id });
      await set(audit.id, { status: "done", conversationId: conversation.id, evaluationId: evaluation.id, finishedAt: new Date() });
    } catch (err) {
      deps.log.warn({ err, auditId }, "Call audit failed");
      await set(audit.id, { status: "failed", error: (err instanceof Error ? err.message : String(err)).slice(0, 500), audio: null, finishedAt: new Date() });
    }
  }

  return { run };
}

const workspaceParams = z.object({ workspaceId: z.string().min(1) });

export function callAuditRoutes(app: FastifyInstance, authenticate: Authenticate, deps: Pick<CallAuditDeps, "queue">) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const base = "/workspaces/:workspaceId/call-audits";

  app.get(base, async (req): Promise<CallAudit[]> => {
    const scope = await inWorkspace(member(req), workspaceParams.parse(req.params).workspaceId);
    const audits = await prisma.callAudit.findMany({ where: within(scope), orderBy: { createdAt: "desc" }, take: 100, omit: { audio: true, transcript: true } });
    const [nameOf, evaluations] = await Promise.all([
      employeeNames(scope, audits.map((a) => a.employeeId)),
      prisma.evaluation.findMany({ where: { id: { in: audits.flatMap((a) => (a.evaluationId ? [a.evaluationId] : [])) }, ...within(scope) }, select: { id: true, score: true, passed: true } }),
    ]);
    const scored = new Map(evaluations.map((e) => [e.id, e]));
    return audits.map((a) => {
      const e = a.evaluationId ? scored.get(a.evaluationId) : undefined;
      return {
        id: a.id,
        name: a.name,
        employeeId: a.employeeId,
        employeeName: nameOf(a.employeeId),
        source: a.source as CallAudit["source"],
        status: a.status as CallAuditStatus,
        error: a.error,
        conversationId: a.conversationId,
        score: e?.score == null ? null : Math.round(e.score),
        passed: e?.passed ?? null,
        createdAt: a.createdAt.toISOString(),
      };
    });
  });

  app.post(base, { bodyLimit: Math.ceil((CALL_AUDIT_MAX_BYTES * 4) / 3) + 64 * 1024 }, async (req, reply) => {
    const caller = admin(req);
    const scope = await inWorkspace(caller, workspaceParams.parse(req.params).workspaceId);
    const input = callAuditSchema.parse(req.body);
    if (!(await prisma.aiEmployee.findFirst({ where: { id: input.employeeId, ...within(scope) }, select: { id: true } }))) throw httpError(404, "Employee not found");
    const recent = await prisma.callAudit.count({ where: { ...within(scope), createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (recent >= AUDITS_PER_HOUR) throw httpError(429, `At most ${AUDITS_PER_HOUR} audits an hour in this workspace; try again later`);
    const audio = input.audioBase64 === undefined ? null : Buffer.from(input.audioBase64, "base64");
    if (audio && (audio.length === 0 || audio.length > CALL_AUDIT_MAX_BYTES)) throw httpError(400, "Use a recording of 10 MB or less");
    const audit = await prisma.callAudit.create({
      data: {
        ...within(scope),
        employeeId: input.employeeId,
        name: input.name,
        source: audio ? "upload" : "url",
        sourceUrl: input.url ?? null,
        audio,
        mimeType: audio ? (input.mimeType ?? "audio/wav") : null,
        language: input.language,
        status: "pending",
        createdBy: caller.userId,
      },
      select: { id: true },
    });
    await deps.queue("call-audit/run", { auditId: audit.id });
    return reply.code(202).send({ id: audit.id });
  });
}
