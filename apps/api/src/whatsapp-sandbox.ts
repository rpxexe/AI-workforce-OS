// The WhatsApp QR test: the dashboard shows two QR codes for the platform's Twilio sandbox ("join <words>", then
// "test <code>"). The code binds the sender's phone to an employee for 24 hours; its messages are then answered through the
// normal channel pipeline on a virtual channel (channels/virtual.ts).
import { randomInt } from "node:crypto";
import type { InboundMessage, WhatsAppProvider } from "@workforce/channels";
import { prisma } from "@workforce/database";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { sandboxChannel, sandboxNumber } from "./channels/virtual.ts";
import type { ChannelService } from "./channels/service.ts";
import { employeeParams, within } from "./employees.ts";

export const SANDBOX_UNBOUND = "Scan the code in your dashboard first to test an AI employee here.";
const CODE_MS = 15 * 60_000;
const SESSION_MS = 24 * 60 * 60_000;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789";
const TEST = /^\s*test\s+([A-Z2-9]{6})\s*$/i;
const digits = (s: string) => s.replace(/\D/g, "");

/** Whether a webhook's receiving number is the platform's sandbox. */
export const isSandboxAddress = (address: string) => {
  const number = sandboxNumber();
  return number !== null && digits(number) === digits(address);
};

/**
 * A message that reached the sandbox number: "test <code>" binds the phone, a bound phone's messages are answered by its
 * employee, anything else gets the one-line instruction. Neither the bind nor the instruction reaches the model.
 */
export async function handleSandbox(deps: { service: ChannelService; provider: WhatsAppProvider; log: FastifyBaseLogger }, inbound: InboundMessage) {
  const number = sandboxNumber() ?? "";
  const tell = (text: string) =>
    deps.provider.send({ address: number, to: inbound.from, text }).catch((err: unknown) => deps.log.error({ err }, "Replying on the WhatsApp sandbox failed"));
  const code = TEST.exec(inbound.text)?.[1]?.toUpperCase();
  const now = new Date();
  if (code) {
    // Deleting is the claim: a code binds once.
    const claimed = await prisma.whatsAppSandboxCode.findFirst({ where: { code, expiresAt: { gt: now } } });
    if (!claimed || (await prisma.whatsAppSandboxCode.deleteMany({ where: { code } })).count === 0) return tell(SANDBOX_UNBOUND);
    const data = { organizationId: claimed.organizationId, workspaceId: claimed.workspaceId, employeeId: claimed.employeeId, expiresAt: new Date(now.getTime() + SESSION_MS) };
    await prisma.whatsAppSandboxSession.upsert({ where: { phone: inbound.from }, create: { phone: inbound.from, ...data }, update: data });
    const employee = await prisma.aiEmployee.findUnique({ where: { id: claimed.employeeId }, select: { publishedVersion: { select: { name: true } } } });
    return tell(`Connected to ${employee?.publishedVersion?.name ?? "the employee"} for 24 hours. Say hi!`);
  }
  const session = await prisma.whatsAppSandboxSession.findUnique({ where: { phone: inbound.from } });
  if (!session || session.expiresAt <= now) return tell(SANDBOX_UNBOUND);
  await deps.service.receive(sandboxChannel(session), inbound);
}

export function whatsappSandboxRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, inWorkspace } = guards(authenticate);
  // A code for the signed-in member to send from their phone; 404 when the sandbox is not set up.
  app.post("/workspaces/:workspaceId/employees/:id/whatsapp-sandbox", async (req) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const user = member(req);
    const scope = await inWorkspace(user, workspaceId);
    const number = sandboxNumber();
    const join = process.env.TWILIO_WHATSAPP_SANDBOX_JOIN?.trim();
    if (!number || !join) throw httpError(404, "Not found");
    if (!(await prisma.aiEmployee.findFirst({ where: { id, ...within(scope) }, select: { id: true } }))) throw httpError(404, "Employee not found");
    const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const expiresAt = new Date(Date.now() + CODE_MS);
    await prisma.whatsAppSandboxCode.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await prisma.whatsAppSandboxCode.create({ data: { code, ...within(scope), employeeId: id, userId: scope.userId, expiresAt } });
    const link = (text: string) => `https://wa.me/${digits(number)}?text=${encodeURIComponent(text)}`;
    return { number, joinText: join, joinUrl: link(join), testText: `test ${code}`, testUrl: link(`test ${code}`), expiresAt: expiresAt.toISOString() };
  });
}
