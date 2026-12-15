// Phase G1: an employee's simulations. Cases live in its regression suite (source "simulation") and play on runs of
// kind "simulation" in the evaluation worker; the publish check reports the newest run of a version. Nothing here
// blocks publishing.
import { configOf, GeneratorError, suggestScenarios } from "@workforce/agent-runtime";
import { prisma } from "@workforce/database";
import { ensureDefaultEvaluators } from "@workforce/evaluation-worker";
import { SIMULATION_LIMITS, simulationCaseSchema, type EvaluationFinding, type PublishCheck, type SimulationList } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import type { Ai } from "./channels/service.ts";
import { within } from "./employees.ts";
import { regressionSuite } from "./improvements.ts";
import type { JobEvents } from "./jobs.ts";
import { employeeNames, toCase, toRun } from "./quality.ts";
import type { Counter } from "./shared.ts";

const params = z.object({ workspaceId: z.string().min(1), id: z.string().min(1) });
const caseParams = params.extend({ caseId: z.string().min(1) });
const runBody = z.object({ version: z.number().int().positive().optional() });
const checkQuery = z.object({ version: z.coerce.number().int().positive().optional() });
const HOUR_MS = 60 * 60 * 1000;
// EvalDataset.employeeId is unique, so `dataset: { employeeId }` here and `datasetId` in caseIdsFor pick the same cases.
const SIMULATION = { source: "simulation" } as const;
const runInclude = { employeeVersion: { select: { number: true } } } as const;

type Scope = { organizationId: string; workspaceId: string };
type Queue = (name: "evaluation/dataset.run", data: JobEvents["evaluation/dataset.run"]) => Promise<void>;

export function simulationRoutes(app: FastifyInstance, authenticate: Authenticate, ai: Pick<Ai, "provider" | "timeoutMs">, queue: Queue, count: Counter) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const base = "/workspaces/:workspaceId/employees/:id/simulations";

  const employeeOf = async (scope: Scope, id: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id, ...scope }, select: { id: true } });
    if (!employee) throw httpError(404, "Employee not found");
    return employee;
  };
  /** A version by number, else the latest. */
  const versionOf = async (employeeId: string, number?: number) => {
    const version = await prisma.aiEmployeeVersion.findFirst({ where: { employeeId, ...(number && { number }) }, orderBy: { number: "desc" } });
    if (!version) throw httpError(404, number ? `Version ${number} not found` : "This employee has no versions");
    return version;
  };
  const caseOf = async (scope: Scope, employeeId: string, caseId: string) => {
    const row = await prisma.evalCase.findFirst({ where: { id: caseId, ...SIMULATION, dataset: { employeeId, ...scope } }, select: { id: true } });
    if (!row) throw httpError(404, "Simulation not found");
    return row;
  };
  const cases = (employeeId: string) => prisma.evalCase.findMany({ where: { ...SIMULATION, dataset: { employeeId } }, orderBy: { createdAt: "asc" } });

  app.get(base, async (req): Promise<SimulationList> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(member(req), workspaceId));
    await employeeOf(scope, id);
    const [rows, latest] = await Promise.all([
      cases(id),
      prisma.evalRun.findFirst({ where: { ...scope, employeeId: id, kind: "simulation" }, orderBy: { createdAt: "desc" }, include: runInclude }),
    ]);
    const nameOf = await employeeNames(scope, [id]);
    return { cases: rows.map(toCase), latestRun: latest && toRun(latest, nameOf) };
  });

  app.post(base, async (req, reply) => {
    const { workspaceId, id } = params.parse(req.params);
    const auth = await inWorkspace(admin(req), workspaceId);
    const scope = within(auth);
    const body = simulationCaseSchema.parse(req.body);
    await employeeOf(scope, id);
    const suite = await regressionSuite(auth, id);
    if ((await prisma.evalCase.count({ where: { datasetId: suite.id, ...SIMULATION } })) >= SIMULATION_LIMITS.casesPerEmployee)
      throw httpError(409, `At most ${SIMULATION_LIMITS.casesPerEmployee} simulations per employee. Delete one first.`);
    const created = await prisma.evalCase.create({ data: { datasetId: suite.id, ...SIMULATION, messages: [], ...body } });
    return reply.code(201).send(toCase(created));
  });

  app.put(`${base}/:caseId`, async (req) => {
    const { workspaceId, id, caseId } = caseParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const body = simulationCaseSchema.parse(req.body);
    await caseOf(scope, id, caseId);
    return toCase(await prisma.evalCase.update({ where: { id: caseId }, data: body }));
  });

  app.delete(`${base}/:caseId`, async (req, reply) => {
    const { workspaceId, id, caseId } = caseParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await caseOf(scope, id, caseId);
    await prisma.evalCase.delete({ where: { id: caseId } });
    return reply.code(204).send();
  });

  // Proposals from the employee's latest version; the admin adds the ones they want.
  app.post(`${base}/suggest`, async (req) => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await employeeOf(scope, id);
    const version = await versionOf(id);
    if ((await count(`simulations-suggest:${scope.organizationId}`, HOUR_MS)).count > SIMULATION_LIMITS.suggestionsPerHour)
      throw httpError(429, `At most ${SIMULATION_LIMITS.suggestionsPerHour} scenario suggestions an hour in this organization; try again later`);
    let provider;
    try {
      provider = ai.provider({ ...scope, employeeId: id, task: "evaluation" });
    } catch (err) {
      req.log.error(err, "AI provider is misconfigured");
      throw httpError(503, "The AI provider is not configured correctly on the server.");
    }
    try {
      return { suggestions: await suggestScenarios({ provider, config: configOf(version), timeoutMs: ai.timeoutMs }) };
    } catch (err) {
      req.log.error(err, "Scenario suggestions failed");
      throw httpError(502, err instanceof GeneratorError ? "No usable scenarios came back; try again" : "The model could not answer; try again");
    }
  });

  // Plays every simulation on a version (default: the latest), in the background. Admins only: it spends money.
  app.post(`${base}/runs`, async (req, reply) => {
    const { workspaceId, id } = params.parse(req.params);
    const auth = await inWorkspace(admin(req), workspaceId);
    const scope = within(auth);
    const body = runBody.parse(req.body ?? {});
    await employeeOf(scope, id);
    const version = await versionOf(id, body.version);
    const total = await prisma.evalCase.count({ where: { ...SIMULATION, dataset: { employeeId: id } } });
    if (total === 0) throw httpError(400, "Add a simulation first.");
    const suite = await regressionSuite(auth, id);
    await ensureDefaultEvaluators(scope);
    // The lock makes the check and the insert one step per employee: two requests at once cannot both pass.
    const run = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"simulation:" + id}))`;
      if (await tx.evalRun.findFirst({ where: { ...scope, employeeId: id, kind: "simulation", status: { in: ["PENDING", "RUNNING"] } }, select: { id: true } }))
        throw httpError(409, "Simulations are already running for this employee.");
      const recent = await tx.evalRun.count({ where: { organizationId: scope.organizationId, kind: "simulation", createdAt: { gte: new Date(Date.now() - HOUR_MS) } } });
      if (recent >= SIMULATION_LIMITS.runsPerHour) throw httpError(429, `At most ${SIMULATION_LIMITS.runsPerHour} simulation runs an hour in this organization; try again later`);
      return tx.evalRun.create({
        data: { ...scope, datasetId: suite.id, employeeId: id, employeeVersionId: version.id, total, startedBy: auth.userId, kind: "simulation" },
        include: runInclude,
      });
    });
    await queue("evaluation/dataset.run", { runId: run.id });
    return reply.code(202).send(toRun(run, await employeeNames(scope, [id])));
  });

  app.get(`${base}/check`, async (req): Promise<PublishCheck> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(member(req), workspaceId));
    const { version: number } = checkQuery.parse(req.query);
    await employeeOf(scope, id);
    const version = await versionOf(id, number);
    if ((await prisma.evalCase.count({ where: { ...SIMULATION, dataset: { employeeId: id } } })) === 0) return { status: "no_simulations", run: null, failed: [] };
    const row = await prisma.evalRun.findFirst({
      where: { ...scope, employeeId: id, kind: "simulation", employeeVersionId: version.id },
      orderBy: { createdAt: "desc" },
      include: runInclude,
    });
    if (!row) return { status: "not_run", run: null, failed: [] };
    const run = toRun(row, await employeeNames(scope, [id]));
    if (row.status === "PENDING" || row.status === "RUNNING") return { status: "running", run, failed: [] };
    const evaluations = await prisma.evaluation.findMany({
      where: { datasetRunId: row.id, OR: [{ status: "FAILED" }, { passed: false }] },
      orderBy: { createdAt: "asc" },
      include: { results: { where: { passed: false }, orderBy: { createdAt: "asc" } } },
    });
    const names = new Map(
      (await prisma.evalCase.findMany({ where: { id: { in: evaluations.flatMap((e) => (e.caseId ? [e.caseId] : [])) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]),
    );
    const failed = evaluations.map((e) => {
      const result = e.results[0];
      // Written only by the evaluation worker, in this shape.
      const finding = (result?.details as { findings?: EvaluationFinding[] } | undefined)?.findings?.[0]?.message ?? result?.reason ?? e.error;
      return { caseId: e.caseId ?? "", name: (e.caseId && names.get(e.caseId)) || "Deleted simulation", conversationId: e.conversationId, finding: finding ?? null };
    });
    return { status: failed.length > 0 || row.status === "FAILED" ? "failed" : "passed", run, failed };
  });
}
