// Describe-the-employee: drafts an AI employee from an admin's plain-language description. Writes nothing;
// the dashboard fills its create form with the draft and creates the employee through the usual routes.
import { errorMessage, generateEmployee, GeneratorError, type GeneratorCatalog } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { generateEmployeeSchema, type GeneratedEmployee } from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import type { FastifyInstance } from "fastify";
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

export function generatorRoutes(app: FastifyInstance, authenticate: Authenticate, ai: Pick<Ai, "provider" | "timeoutMs">, count: Counter) {
  const { admin, inWorkspace } = guards(authenticate);

  app.post("/workspaces/:workspaceId/employees/generate", async (req): Promise<GeneratedEmployee> => {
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

    try {
      return await generateEmployee({ provider, request, catalog, timeoutMs: ai.timeoutMs });
    } catch (err) {
      req.log.error(err, "Employee generator failed");
      throw httpError(502, err instanceof GeneratorError ? "The generator could not answer; try again or reword the description" : `The generator could not answer: ${errorMessage(err)}`);
    }
  });
}
