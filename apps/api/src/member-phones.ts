// Phase G2: the phone each team member takes bridge calls on. Members and their names live in the sign-in tables (identity.ts); only the phone is here.
import { prisma } from "@workforce/database";
import { ADMIN_ROLE, memberPhoneSchema, type MemberPhoneInfo } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";

export function memberPhoneRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member } = guards(authenticate);

  app.get("/member-phones", async (req): Promise<MemberPhoneInfo[]> => {
    const { organizationId } = member(req);
    return prisma.memberPhone.findMany({ where: { organizationId }, select: { userId: true, phone: true } });
  });

  // People set their own phone; admins set anyone's.
  app.put("/member-phones/:userId", async (req): Promise<MemberPhoneInfo[]> => {
    const auth = member(req);
    const { userId } = z.object({ userId: z.string().min(1).max(100) }).parse(req.params);
    if (userId !== auth.userId && auth.role !== ADMIN_ROLE) throw httpError(403, "Only organization admins can change someone else's phone");
    const { phone } = memberPhoneSchema.parse(req.body);
    const { organizationId } = auth;
    if (phone === null) await prisma.memberPhone.deleteMany({ where: { organizationId, userId } });
    else await prisma.memberPhone.upsert({ where: { organizationId_userId: { organizationId, userId } }, create: { organizationId, userId, phone }, update: { phone } });
    return prisma.memberPhone.findMany({ where: { organizationId }, select: { userId: true, phone: true } });
  });
}
