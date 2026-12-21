// Phase G2: consent records for India's 140 series (promotional calls). A call from a 140 number is placed only to someone
// whose consent is on record. Records are per organization; withdrawing keeps the row, so there is a history.
import { prisma } from "@workforce/database";
import { addCallConsentsSchema, e164, isPromotionalNumber, type AddCallConsents, type CallConsentInfo } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";

/** Throws unless `from` may call `to`. 403, so a call list fails that one contact and goes on. */
export async function assertConsent(organizationId: string, from: string, to: string) {
  if (!isPromotionalNumber(from)) return;
  if ((await prisma.callConsent.count({ where: { organizationId, phone: to, revokedAt: null } })) === 0)
    throw httpError(403, `${from} is a 140 (promotional) number and there is no consent on record for ${to}`);
}

/** Records consent for each phone. A phone that has a record keeps its first one, unless it was withdrawn. */
export async function addConsents(organizationId: string, { phones, source }: AddCallConsents, createdBy: string): Promise<{ added: number }> {
  const unique = [...new Set(phones)];
  const [renewed, created] = await prisma.$transaction([
    prisma.callConsent.updateMany({ where: { organizationId, phone: { in: unique }, revokedAt: { not: null } }, data: { revokedAt: null, source, createdBy, createdAt: new Date() } }),
    prisma.callConsent.createMany({ data: unique.map((phone) => ({ organizationId, phone, source, createdBy })), skipDuplicates: true }),
  ]);
  return { added: renewed.count + created.count };
}

export async function withdrawConsent(organizationId: string, phone: string) {
  const { count } = await prisma.callConsent.updateMany({ where: { organizationId, phone, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) throw httpError(404, "No consent on record for this number");
}

/** The consent record of a number (withdrawn ones included), or null when there has never been one. */
export async function consentOf(organizationId: string, phone: string): Promise<CallConsentInfo | null> {
  const row = await prisma.callConsent.findUnique({ where: { organizationId_phone: { organizationId, phone } } });
  return row && { phone: row.phone, source: row.source, createdAt: row.createdAt.toISOString(), revokedAt: row.revokedAt?.toISOString() ?? null };
}

export function callConsentRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, admin } = guards(authenticate);

  app.get("/call-consents/:phone", async (req): Promise<CallConsentInfo> => {
    const { organizationId } = member(req);
    const { phone } = z.object({ phone: e164 }).parse(req.params);
    const row = await consentOf(organizationId, phone);
    if (!row) throw httpError(404, "No consent on record for this number");
    return row;
  });

  app.post("/call-consents", async (req, reply): Promise<{ added: number }> => {
    const auth = admin(req);
    const result = await addConsents(auth.organizationId, addCallConsentsSchema.parse(req.body), auth.userId);
    reply.code(201);
    return result;
  });

  app.delete("/call-consents/:phone", async (req, reply) => {
    const { organizationId } = admin(req);
    await withdrawConsent(organizationId, z.object({ phone: e164 }).parse(req.params).phone);
    return reply.code(204).send();
  });
}
