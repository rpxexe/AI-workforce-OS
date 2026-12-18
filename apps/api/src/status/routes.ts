// Phase 20: the public status page (GET /status, /status/summary) and its incidents, managed by platform admins.
import { prisma, type Prisma } from "@workforce/database";
import {
  COMPONENT_IDS,
  componentState,
  dayLevel,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  overallState,
  STATUS_COMPONENTS,
  type ComponentId,
  type IncidentImpact,
  type IncidentStatus,
  type StatusIncident,
  type StatusPage,
  type StatusSummary,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError } from "../auth.ts";
import { platformAdmin, platformAudit, platformPermission } from "../platform/auth.ts";

const DAY_MS = 86_400_000;
const DAYS = 90;
const PAST_DAYS = 14;

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  impact: z.enum(INCIDENT_IMPACTS),
  components: z.array(z.enum(COMPONENT_IDS)).min(1),
  body: z.string().trim().min(1).max(5000),
});
const updateSchema = z.object({ status: z.enum(INCIDENT_STATUSES), body: z.string().trim().min(1).max(5000) });
const editSchema = createSchema.omit({ body: true }).partial();
const idParams = z.object({ id: z.string().min(1) });

type IncidentRow = Prisma.StatusIncidentGetPayload<{ include: { updates: true } }>;

const toIncident = (r: IncidentRow): StatusIncident => ({
  id: r.id,
  title: r.title,
  impact: r.impact as IncidentImpact,
  status: r.status as IncidentStatus,
  components: r.components as ComponentId[],
  startedAt: r.startedAt.toISOString(),
  resolvedAt: r.resolvedAt?.toISOString() ?? null,
  updates: [...r.updates]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((u) => ({ status: u.status as IncidentStatus, body: u.body, createdAt: u.createdAt.toISOString() })),
});

const utcDay = (t: number) => new Date(Math.floor(t / DAY_MS) * DAY_MS);

/** Builds the whole page from checks, days and incidents. Only components with a check in the last 48 hours are listed. */
export async function statusPage(now = new Date()): Promise<StatusPage> {
  const firstDay = utcDay(now.getTime() - (DAYS - 1) * DAY_MS);
  const ids = STATUS_COMPONENTS.map((c) => c.id as string);
  const [recent, monitored, days, incidents] = await Promise.all([
    prisma.statusCheck.findMany({ where: { component: { in: ids }, checkedAt: { gte: new Date(now.getTime() - 10 * 60_000) } } }),
    prisma.statusCheck.groupBy({ by: ["component"], where: { component: { in: ids } } }),
    prisma.statusDay.findMany({ where: { component: { in: ids }, day: { gte: firstDay } } }),
    prisma.statusIncident.findMany({
      where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: firstDay } }] },
      include: { updates: true },
      orderBy: { startedAt: "desc" },
    }),
  ]);
  const open = incidents.filter((i) => !i.resolvedAt);
  // Monitored components, plus any an open incident names: an incident never hides behind a missing check.
  const listed = new Set([...monitored.map((m) => m.component), ...open.flatMap((i) => i.components)]);

  const components = STATUS_COMPONENTS.filter((c) => listed.has(c.id)).map((c) => {
    const impacts = open.filter((i) => i.components.includes(c.id)).map((i) => i.impact as IncidentImpact);
    const openImpact = impacts.length ? (overallState(impacts) as IncidentImpact) : null;
    const state = componentState(
      recent.filter((r) => r.component === c.id),
      openImpact,
      now,
    );
    let ok = 0;
    let total = 0;
    const dayRows = Array.from({ length: DAYS }, (_, n) => {
      const start = firstDay.getTime() + n * DAY_MS;
      const row = days.find((d) => d.component === c.id && d.day.getTime() === start) ?? null;
      const that = incidents.filter(
        (i) => i.components.includes(c.id) && i.startedAt.getTime() < start + DAY_MS && (i.resolvedAt?.getTime() ?? now.getTime()) >= start,
      );
      if (row?.checks) {
        ok += row.checks - row.failures;
        total += row.checks;
      }
      return {
        day: new Date(start).toISOString().slice(0, 10),
        uptime: row?.checks ? (row.checks - row.failures) / row.checks : null,
        level: dayLevel(row, that.some((i) => i.impact === "major_outage")),
        incidents: that.map((i) => i.title),
      };
    });
    return { id: c.id, name: c.name, group: c.group, state, uptime90: total ? ok / total : null, days: dayRows };
  });

  const pastFrom = now.getTime() - PAST_DAYS * DAY_MS;
  return {
    status: overallState(components.map((c) => c.state)),
    updatedAt: now.toISOString(),
    components,
    active: open.map(toIncident),
    past: incidents.filter((i) => i.resolvedAt && i.resolvedAt.getTime() >= pastFrom).map(toIncident),
  };
}

export function statusRoutes(app: FastifyInstance, { cacheMs }: { cacheMs: number }) {
  // One cached page per API process: the public page may be hit hard during an outage.
  let cached: { at: number; page: Promise<StatusPage> } | null = null;
  const page = () => {
    const now = Date.now();
    if (!cached || now - cached.at >= cacheMs) {
      cached = { at: now, page: statusPage(new Date(now)) };
      cached.page.catch(() => (cached = null));
    }
    return cached.page;
  };

  app.get("/status", async (_req, reply): Promise<StatusPage> => {
    reply.header("cache-control", "public, max-age=30");
    return page();
  });
  app.get("/status/summary", async (_req, reply): Promise<StatusSummary> => {
    reply.header("cache-control", "public, max-age=30");
    const { status, updatedAt } = await page();
    return { status, updatedAt };
  });

  // ---- incidents (platform admins) ----

  const load = async (id: string) => {
    const row = await prisma.statusIncident.findUnique({ where: { id }, include: { updates: true } });
    if (!row) throw httpError(404, "Incident not found");
    return row;
  };
  const changed = () => void (cached = null); // the next public read shows the change at once

  app.get("/platform/status/incidents", async (req): Promise<StatusIncident[]> => {
    await platformAdmin(req);
    const rows = await prisma.statusIncident.findMany({ include: { updates: true }, orderBy: { startedAt: "desc" }, take: 50 });
    return rows.map(toIncident);
  });

  app.post("/platform/status/incidents", async (req, reply): Promise<StatusIncident> => {
    const actor = await platformPermission(req, "incidents");
    const { title, impact, components, body } = createSchema.parse(req.body);
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.statusIncident.create({
        data: { title, impact, status: "investigating", components, updates: { create: { status: "investigating", body, adminId: actor.adminId } } },
        include: { updates: true },
      });
      await platformAudit(tx, { actorId: actor.adminId, action: "status_incident_created", ip: req.ip, detail: { incidentId: created.id, title, impact, components } });
      return created;
    });
    changed();
    return reply.code(201).send(toIncident(row));
  });

  app.post("/platform/status/incidents/:id/updates", async (req): Promise<StatusIncident> => {
    const actor = await platformPermission(req, "incidents");
    const { id } = idParams.parse(req.params);
    const { status, body } = updateSchema.parse(req.body);
    const current = await load(id);
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.statusIncident.update({
        where: { id },
        // A second "resolved" update keeps the first resolution time.
        data: { status, resolvedAt: status === "resolved" ? (current.resolvedAt ?? new Date()) : null, updates: { create: { status, body, adminId: actor.adminId } } },
        include: { updates: true },
      });
      await platformAudit(tx, { actorId: actor.adminId, action: "status_incident_updated", ip: req.ip, detail: { incidentId: id, status } });
      return updated;
    });
    changed();
    return toIncident(row);
  });

  app.patch("/platform/status/incidents/:id", async (req): Promise<StatusIncident> => {
    const actor = await platformPermission(req, "incidents");
    const { id } = idParams.parse(req.params);
    const data = editSchema.parse(req.body);
    await load(id);
    const row = await prisma.$transaction(async (tx) => {
      const edited = await tx.statusIncident.update({ where: { id }, data, include: { updates: true } });
      await platformAudit(tx, { actorId: actor.adminId, action: "status_incident_edited", ip: req.ip, detail: { incidentId: id, ...data } });
      return edited;
    });
    changed();
    return toIncident(row);
  });

  // Removes an incident and its updates from the status page and its history (test incidents, mistakes, old ones).
  app.delete("/platform/status/incidents/:id", async (req, reply) => {
    const actor = await platformPermission(req, "incidents");
    const { id } = idParams.parse(req.params);
    const current = await load(id);
    await prisma.$transaction(async (tx) => {
      await tx.statusIncident.delete({ where: { id } });
      await platformAudit(tx, { actorId: actor.adminId, action: "status_incident_deleted", ip: req.ip, detail: { incidentId: id, title: current.title } });
    });
    changed();
    return reply.code(204).send();
  });
}

