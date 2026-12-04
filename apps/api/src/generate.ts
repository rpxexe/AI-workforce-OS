// Describe-the-employee: drafts an AI employee from an admin's plain-language description. Writes nothing;
// the dashboard fills its create form with the draft and creates the employee through the usual routes.
import { Readable } from "node:stream";
import { errorMessage, generateEmployee, GeneratorError, type GeneratorCatalog } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { generateEmployeeSchema, type GeneratedEmployee, type GenerateEvent } from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import type { Ai } from "./channels/service.ts";
import { within } from "./employees.ts";
import type { Counter } from "./shared.ts";

const GENERATIONS_PER_HOUR = 10;
const HOUR_MS = 3_600_000;
/** The most knowledge sources and workflows listed to the model. */
const CATALOG_LIMIT = 100;

const workspaceParams = z.object({ workspaceId: z.string().min(1) });
/** Stack traces go to the dashboard only in development: they show the server's file paths. */
const SEND_STACKS = process.env.NODE_ENV !== "production";

/** What the admin sees when the model fails: our own words for an unusable answer, the provider's otherwise. */
const failure = (err: unknown) =>
  err instanceof GeneratorError ? "The generator could not answer; try again or reword the description" : `The generator could not answer: ${errorMessage(err)}`;

export function generatorRoutes(app: FastifyInstance, authenticate: Authenticate, ai: Pick<Ai, "provider" | "timeoutMs">, count: Counter) {
  const { admin, inWorkspace } = guards(authenticate);

  /** Everything before the model call, shared by both routes: who may ask, the model, the hourly limit, the catalog. */
  const prepare = async (req: FastifyRequest) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const request = generateEmployeeSchema.parse(req.body);
    let provider: AIProvider;
    try {
      provider = ai.provider({ ...within(scope), task: "default" });
    } catch (err) {
      req.log.error(err, "AI provider is misconfigured");
      throw httpError(503, "The AI provider is not configured correctly on the server.");
    }
    // Counted only once a model can answer, so a misconfigured provider does not use up the hour.
    // Shared by every API instance, like the provider test limit.
    const { count: used } = await count(`employeegen:${scope.workspaceId}`, HOUR_MS);
    if (used > GENERATIONS_PER_HOUR) throw httpError(429, `At most ${GENERATIONS_PER_HOUR} generations an hour in this workspace; try again later`);

    const [sources, workflows] = await Promise.all([
      prisma.knowledgeSource.findMany({ where: within(scope), select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: CATALOG_LIMIT }),
      prisma.workflow.findMany({ where: { ...within(scope), deletedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: CATALOG_LIMIT }),
    ]);
    const catalog: GeneratorCatalog = {
      tools: toolRegistry.list().map((t) => ({ name: t.name, title: t.title, description: t.description })),
      sources,
      workflows,
    };
    return { provider, request, catalog };
  };

  app.post("/workspaces/:workspaceId/employees/generate", async (req): Promise<GeneratedEmployee> => {
    const { provider, request, catalog } = await prepare(req);
    try {
      return await generateEmployee({ provider, request, catalog, timeoutMs: ai.timeoutMs });
    } catch (err) {
      req.log.error(err, "Employee generator failed");
      throw httpError(502, failure(err));
    }
  });

  // The same draft as server-sent events: steps and decisions as the model's answer reaches them, then the draft.
  // Refusals (403, 429, 503, a bad body) come before the stream opens, as normal errors.
  app.post("/workspaces/:workspaceId/employees/generate/stream", async (req, reply) => {
    const { provider, request, catalog } = await prepare(req);
    const frame = (event: GenerateEvent) => `data: ${JSON.stringify(event)}\n\n`;
    async function* events() {
      const queue: GenerateEvent[] = [];
      let wake: (() => void) | null = null;
      let finished = false;
      const push = (event: GenerateEvent) => {
        queue.push(event);
        wake?.();
      };
      generateEmployee({ provider, request, catalog, timeoutMs: ai.timeoutMs, onEvent: push })
        .then((draft) => push({ type: "done", draft }))
        .catch((err: unknown) => {
          req.log.error(err, "Employee generator failed");
          const stack = SEND_STACKS && err instanceof Error ? err.stack : undefined;
          push({ type: "error", error: failure(err), ...(stack && { stack }) });
        })
        .finally(() => {
          finished = true;
          wake?.();
        });
      for (;;) {
        while (queue.length > 0) yield frame(queue.shift()!);
        if (finished) return;
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    }
    return reply.header("content-type", "text/event-stream").header("cache-control", "no-cache").header("x-accel-buffering", "no").send(Readable.from(events()));
  });
}
