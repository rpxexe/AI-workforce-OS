// Phase B: an employee's post-call destinations (where each analyzed call is sent) and their delivery logs.
// Members read; admins change. Secrets (a webhook's signing secret, Slack and Sheets URLs) are sealed and never sent back.
import { prisma, type Prisma } from "@workforce/database";
import { sealCredentials } from "@workforce/providers";
import {
  createDestinationSchema,
  destinationFiltersSchema,
  destinationIncludeSchema,
  SECRET_URL_TYPES,
  updateDestinationSchema,
  type CreateDestination,
  type CreatedDestination,
  type DestinationAttempt,
  type DestinationConfig,
  type DestinationDeliveryRecord,
  type DestinationInfo,
  type DestinationType,
  type UpdateDestination,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assertPublicBaseUrl } from "./ai.ts";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import type { PostCallService } from "./post-call.ts";
import { newWebhookSecret } from "./public/webhooks.ts";

const WEEK_MS = 7 * 86_400_000;
const params = z.object({ workspaceId: z.string().min(1), employeeId: z.string().min(1) });
const destinationParams = params.extend({ destinationId: z.string().min(1) });

/** "…" and the last 6 characters: enough to tell two URLs apart, not enough to use one. */
export const hint = (url: string) => `…${url.slice(-6)}`;

type Row = Prisma.CallDestinationGetPayload<object>;
type Tenant = { organizationId: string; workspaceId: string };

export function destinationRoutes(app: FastifyInstance, authenticate: Authenticate, deps: { secret: string | null; postCall: Pick<PostCallService, "sendTest"> }) {
  const { member, admin, inWorkspace } = guards(authenticate);

  const needSecret = () => {
    if (!deps.secret) throw httpError(503, "AI_CREDENTIALS_KEY is not set on the server (32+ random characters), so destination secrets cannot be stored");
    return deps.secret;
  };

  const employeeIn = async (scope: { organizationId: string; workspaceId: string }, employeeId: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id: employeeId, ...within(scope) }, select: { id: true } });
    if (!employee) throw httpError(404, "Employee not found");
  };

  const findDestination = async (scope: { organizationId: string; workspaceId: string }, employeeId: string, id: string) => {
    const row = await prisma.callDestination.findFirst({ where: { id, employeeId, ...within(scope) } });
    if (!row) throw httpError(404, "Destination not found");
    return row;
  };

  /** What is stored for a config: the secret URL comes out of `config` into the sealed column. */
  const store = async (scope: { organizationId: string }, config: DestinationConfig, previous?: Row) => {
    const field = (path: string, message: string) => Object.assign(httpError(400, message), { issues: [{ path: `config.${path}`, message }] });
    if (config.type === "webhook") {
      try {
        await assertPublicBaseUrl(config.url);
      } catch (err) {
        throw field("url", (err as Error).message);
      }
    }
    if (config.type === "crm" && !(await prisma.providerConnection.findFirst({ where: { id: config.connectionId, organizationId: scope.organizationId, providerType: "crm" } })))
      throw field("connectionId", "Choose one of your CRM connections (Settings > Providers)");
    if (config.type === "sms" && !(await prisma.phoneNumber.findFirst({ where: { id: config.phoneNumberId, organizationId: scope.organizationId } })))
      throw field("phoneNumberId", "Choose one of your phone numbers");
    if ((SECRET_URL_TYPES as string[]).includes(config.type)) {
      const { url, ...rest } = config as { url: string };
      return { config: rest, encryptedSecret: sealCredentials({ url }, needSecret()), urlHint: hint(url), secret: null };
    }
    if (config.type === "webhook") {
      // A webhook keeps its signing secret when only its URL changes.
      if (previous?.type === "webhook" && previous.encryptedSecret) return { config, encryptedSecret: previous.encryptedSecret, secret: null };
      const secret = newWebhookSecret();
      return { config, encryptedSecret: sealCredentials({ secret }, needSecret()), secret };
    }
    return { config, encryptedSecret: null, secret: null };
  };

  const info = async (rows: Row[]): Promise<DestinationInfo[]> => {
    const counts = await prisma.callDelivery.groupBy({
      by: ["destinationId", "status"],
      where: { destinationId: { in: rows.map((r) => r.id) }, status: { in: ["pending", "failed"] }, createdAt: { gte: new Date(Date.now() - WEEK_MS) } },
      _count: { _all: true },
    });
    const count = (id: string, status: string) => counts.find((c) => c.destinationId === id && c.status === status)?._count._all ?? 0;
    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      name: r.name,
      type: r.type as DestinationType,
      config: r.config as DestinationInfo["config"],
      filters: destinationFiltersSchema.parse(r.filters),
      include: destinationIncludeSchema.parse(r.include),
      enabled: r.enabled,
      createdAt: r.createdAt.toISOString(),
      pending: count(r.id, "pending"),
      failed: count(r.id, "failed"),
    }));
  };

  const toDelivery = (d: Prisma.CallDeliveryGetPayload<object>): DestinationDeliveryRecord => ({
    id: d.id,
    callId: d.callId,
    status: d.status as DestinationDeliveryRecord["status"],
    attempts: d.attempts,
    nextAttemptAt: d.status === "pending" ? (d.nextAttemptAt?.toISOString() ?? null) : null,
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    log: d.log as DestinationAttempt[],
  });

  const list = async (scope: Tenant, employeeId: string): Promise<DestinationInfo[]> => {
    await employeeIn(scope, employeeId);
    return info(await prisma.callDestination.findMany({ where: { employeeId, ...within(scope) }, orderBy: { createdAt: "asc" } }));
  };
  const remove = async (scope: Tenant, employeeId: string, id: string) => {
    const row = await findDestination(scope, employeeId, id);
    await prisma.callDestination.delete({ where: { id: row.id } }); // its deliveries go with it
  };

  const base = "/workspaces/:workspaceId/employees/:employeeId/destinations";

  app.get(base, async (req): Promise<DestinationInfo[]> => {
    const { workspaceId, employeeId } = params.parse(req.params);
    return list(await inWorkspace(member(req), workspaceId), employeeId);
  });

  app.post(base, async (req, reply): Promise<CreatedDestination> => {
    const { workspaceId, employeeId } = params.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const created = await create(scope, employeeId, createDestinationSchema.parse(req.body), scope.userId);
    reply.code(201);
    return created;
  });

  const create = async (scope: Tenant, employeeId: string, body: CreateDestination, createdBy: string): Promise<CreatedDestination> => {
    await employeeIn(scope, employeeId);
    const stored = await store(scope, body.config);
    const row = await prisma.callDestination.create({
      data: {
        ...within(scope),
        employeeId,
        name: body.name,
        type: body.config.type,
        config: { ...stored.config, ...(stored.urlHint && { urlHint: stored.urlHint }) },
        encryptedSecret: stored.encryptedSecret,
        filters: body.filters,
        include: body.include,
        enabled: body.enabled,
        createdBy,
      },
    });
    return { destination: (await info([row]))[0]!, secret: stored.secret };
  };

  app.patch(`${base}/:destinationId`, async (req): Promise<DestinationInfo> => {
    const { workspaceId, employeeId, destinationId } = destinationParams.parse(req.params);
    return update(await inWorkspace(admin(req), workspaceId), employeeId, destinationId, updateDestinationSchema.parse(req.body));
  });

  const update = async (scope: Tenant, employeeId: string, destinationId: string, body: UpdateDestination): Promise<DestinationInfo> => {
    const row = await findDestination(scope, employeeId, destinationId);
    const stored = body.config && (await store(scope, body.config, row));
    const updated = await prisma.callDestination.update({
      where: { id: row.id },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.filters && { filters: body.filters }),
        ...(body.include && { include: body.include }),
        ...(body.enabled !== undefined && { enabled: body.enabled }),
        ...(stored && {
          type: body.config!.type,
          config: { ...stored.config, ...(stored.urlHint && { urlHint: stored.urlHint }) },
          encryptedSecret: stored.encryptedSecret,
        }),
      },
    });
    return (await info([updated]))[0]!;
  };

  app.delete(`${base}/:destinationId`, async (req, reply) => {
    const { workspaceId, employeeId, destinationId } = destinationParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    await remove(scope, employeeId, destinationId);
    return reply.code(204).send();
  });

  // Sends a sample call now and answers with the delivery and its first attempt.
  app.post(`${base}/:destinationId/test`, async (req): Promise<DestinationDeliveryRecord> => {
    const { workspaceId, employeeId, destinationId } = destinationParams.parse(req.params);
    return test(await inWorkspace(admin(req), workspaceId), employeeId, destinationId);
  });

  const test = async (scope: Tenant, employeeId: string, destinationId: string): Promise<DestinationDeliveryRecord> => {
    const row = await findDestination(scope, employeeId, destinationId);
    const id = await deps.postCall.sendTest(row);
    return toDelivery(await prisma.callDelivery.findUniqueOrThrow({ where: { id } }));
  };

  // The latest 50 deliveries, newest first.
  app.get(`${base}/:destinationId/deliveries`, async (req): Promise<DestinationDeliveryRecord[]> => {
    const { workspaceId, employeeId, destinationId } = destinationParams.parse(req.params);
    return deliveries(await inWorkspace(member(req), workspaceId), employeeId, destinationId);
  });

  const deliveries = async (scope: Tenant, employeeId: string, destinationId: string): Promise<DestinationDeliveryRecord[]> => {
    const row = await findDestination(scope, employeeId, destinationId);
    const rows = await prisma.callDelivery.findMany({ where: { destinationId: row.id }, orderBy: { createdAt: "desc" }, take: 50 });
    return rows.map(toDelivery);
  };

  // Sends a delivery again with fresh attempts: a failed one to the recipients it missed, a succeeded one (lost) to all.
  app.post(`${base}/:destinationId/deliveries/:deliveryId/redeliver`, async (req): Promise<DestinationDeliveryRecord> => {
    const { workspaceId, employeeId, destinationId } = destinationParams.parse(req.params);
    const { deliveryId } = z.object({ deliveryId: z.string().min(1) }).parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const row = await findDestination(scope, employeeId, destinationId);
    const found = await prisma.callDelivery.findFirst({ where: { id: deliveryId, destinationId: row.id } });
    if (!found) throw httpError(404, "Delivery not found");
    const { count } = await prisma.callDelivery.updateMany({
      where: { id: deliveryId, status: found.status === "pending" ? "never" : found.status },
      data: { status: "pending", attempts: 0, nextAttemptAt: new Date(), lockedUntil: null, deliveredAt: null, ...(found.status === "succeeded" && { sentTo: [] }) },
    });
    if (count === 0) throw httpError(409, "This delivery is already waiting to be sent");
    return toDelivery(await prisma.callDelivery.findUniqueOrThrow({ where: { id: deliveryId } }));
  });

  /** The same actions for the public API; the caller has authorized the tenant ids. */
  return { list, create, remove, update, test, deliveries };
}
export type DestinationActions = ReturnType<typeof destinationRoutes>;
