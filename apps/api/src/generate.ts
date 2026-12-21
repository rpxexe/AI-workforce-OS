// Describe-the-employee: drafts an AI employee from an admin's plain-language description. Writes nothing;
// the dashboard fills its create form with the draft and creates the employee through the usual routes.
import { Readable } from "node:stream";
import { errorMessage, generateEmployee, GeneratorError, generateWorkflow, type GeneratorCatalog } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { generateEmployeeSchema, generateWorkflowSchema, type GenerateEmployee, type GeneratedEmployee, type GeneratedWorkflow, type GenerateEvent, type WorkflowGenerateEvent } from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import type { Ai } from "./channels/service.ts";
import { within } from "./employees.ts";
import type { Counter } from "./shared.ts";

const GENERATIONS_PER_HOUR = 10;
const HOUR_MS = 3_600_000;
/** The most knowledge sources and workflows listed to the model. */
const CATALOG_LIMIT = 100;

type Tenant = { organizationId: string; workspaceId: string };
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
/** Stack traces go to the dashboard only in development: they show the server's file paths. */
const SEND_STACKS = process.env.NODE_ENV !== "production";

/** What the admin sees when the model fails: our own words for an unusable answer, the provider's otherwise. */
const failure = (err: unknown) =>
  err instanceof GeneratorError ? "The generator could not answer; try again or reword the description" : `The generator could not answer: ${errorMessage(err)}`;

/** The employees a workflow step may run as: not archived, by their latest version's name and role. */
async function workflowEmployees(scope: Parameters<typeof within>[0]) {
  const rows = await prisma.aiEmployee.findMany({
    where: { ...within(scope), status: { not: "ARCHIVED" } },
    select: { id: true, versions: { orderBy: { number: "desc" }, take: 1, select: { name: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: CATALOG_LIMIT,
  });
  return rows.map((e) => ({ id: e.id, name: e.versions[0]?.name ?? "", role: e.versions[0]?.role ?? "" }));
}

export function generatorRoutes(app: FastifyInstance, authenticate: Authenticate, ai: Pick<Ai, "provider" | "timeoutMs">, count: Counter) {
  const { admin, inWorkspace } = guards(authenticate);

  /** The model and the hourly limit: shared by every generator route and the public API. */
  const ready = async (scope: Tenant, log: FastifyBaseLogger) => {
    let provider: AIProvider;
    try {
      provider = ai.provider({ ...within(scope), task: "default" });
    } catch (err) {
      log.error(err, "AI provider is misconfigured");
      throw httpError(503, "The AI provider is not configured correctly on the server.");
    }
    // Counted only once a model can answer, so a misconfigured provider does not use up the hour.
    // Shared by every API instance, like the provider test limit.
    const { count: used } = await count(`employeegen:${scope.workspaceId}`, HOUR_MS);
    if (used > GENERATIONS_PER_HOUR) throw httpError(429, `At most ${GENERATIONS_PER_HOUR} generations an hour in this workspace; try again later`);
    return provider;
  };

  /** Who may ask, then `ready`. */
  const access = async (req: FastifyRequest) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    return { scope, provider: await ready(scope, req.log) };
  };

  /** What the employee generator may pick from: tools, knowledge sources and workflows. */
  const catalogOf = async (scope: Tenant): Promise<GeneratorCatalog> => {
    const [sources, workflows] = await Promise.all([
      prisma.knowledgeSource.findMany({ where: within(scope), select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: CATALOG_LIMIT }),
      prisma.workflow.findMany({ where: { ...within(scope), deletedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: CATALOG_LIMIT }),
    ]);
    return { tools: toolRegistry.list().map((t) => ({ name: t.name, title: t.title, description: t.description })), sources, workflows };
  };

  /** Everything before the employee model call, for the streaming route: access and the catalog. */
  const prepare = async (req: FastifyRequest) => {
    const request = generateEmployeeSchema.parse(req.body);
    const { scope, provider } = await access(req);
    return { provider, request, catalog: await catalogOf(scope) };
  };

  /** A whole draft employee (writes nothing); the caller has authorized the tenant. */
  const draftEmployee = async (scope: Tenant, request: GenerateEmployee, log: FastifyBaseLogger): Promise<GeneratedEmployee> => {
    const provider = await ready(scope, log);
    const catalog = await catalogOf(scope);
    try {
      return await generateEmployee({ provider, request, catalog, timeoutMs: ai.timeoutMs });
    } catch (err) {
      log.error(err, "Employee generator failed");
      throw httpError(502, failure(err));
    }
  };

  // A draft workflow from a description; the dashboard creates it through the usual route and opens the editor.
  app.post("/workspaces/:workspaceId/workflows/generate", async (req): Promise<GeneratedWorkflow> => {
    const request = generateWorkflowSchema.parse(req.body);
    const { scope, provider } = await access(req);
    const employees = await workflowEmployees(scope);
    try {
      return await generateWorkflow({ provider, request, catalog: { employees }, timeoutMs: ai.timeoutMs });
    } catch (err) {
      req.log.error(err, "Workflow generator failed");
      throw httpError(502, failure(err));
    }
  });

  app.post("/workspaces/:workspaceId/employees/generate", async (req): Promise<GeneratedEmployee> => {
    const request = generateEmployeeSchema.parse(req.body);
    const { workspaceId } = workspaceParams.parse(req.params);
    return draftEmployee(await inWorkspace(admin(req), workspaceId), request, req.log);
  });

  // The same draft as server-sent events: steps and decisions as the model's answer reaches them, then the draft.
  // Refusals (403, 429, 503, a bad body) come before the stream opens, as normal errors.
  app.post("/workspaces/:workspaceId/employees/generate/stream", async (req, reply) => {
    const { provider, request, catalog } = await prepare(req);
    return sendEvents<GenerateEvent>(req, reply, "Employee generator failed", (push) =>
      generateEmployee({ provider, request, catalog, timeoutMs: ai.timeoutMs, onEvent: push }).then((draft) => ({ type: "done", draft })),
    );
  });

  // A draft workflow as server-sent events, the same way.
  app.post("/workspaces/:workspaceId/workflows/generate/stream", async (req, reply) => {
    const request = generateWorkflowSchema.parse(req.body);
    const { scope, provider } = await access(req);
    const catalog = { employees: await workflowEmployees(scope) };
    return sendEvents<WorkflowGenerateEvent>(req, reply, "Workflow generator failed", (push) =>
      generateWorkflow({ provider, request, catalog, timeoutMs: ai.timeoutMs, onEvent: push }).then((draft) => ({ type: "done", draft })),
    );
  });

  return { draftEmployee };
}

type StreamEvent = { type: string } | { type: "error"; error: string; stack?: string };

/** Streams `run`'s events as server-sent events, then its final event, or an error event if it fails. */
function sendEvents<E extends StreamEvent>(
  req: FastifyRequest,
  reply: FastifyReply,
  failed: string,
  run: (push: (event: E) => void) => Promise<E>,
) {
  const frame = (event: E | StreamEvent) => `data: ${JSON.stringify(event)}

`;
  async function* events() {
    const queue: (E | StreamEvent)[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    const push = (event: E | StreamEvent) => {
      queue.push(event);
      wake?.();
    };
    run(push)
      .then(push)
      .catch((err: unknown) => {
        req.log.error(err, failed);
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
}

export type GeneratorActions = ReturnType<typeof generatorRoutes>;
