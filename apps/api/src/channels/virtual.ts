// Virtual channels: web chats that are not an EmployeeChannel row. A public demo link looks like a web_chat channel
// (id "demo:<link id>", address = its token) so the widget routes, message log and answering need no second path.
import { prisma, type DemoLink, type WhatsAppSandboxSession } from "@workforce/database";
import { DEFAULT_CHAT_GREETING, DEMO_BUSY } from "@workforce/shared";
import { httpError } from "../auth.ts";
import type { ChannelRow } from "./service.ts";

const DEMO = "demo:";
const SANDBOX = "sandbox:";
/** Demo link tokens start with this; every widget key that does is a demo link, not an EmployeeChannel address. */
export const DEMO_TOKEN_PREFIX = "dl_";

/** Where the dashboard runs: the demo page's address, and the one website allowed to show a demo chat. */
export const dashboardOrigin = () => (process.env.DASHBOARD_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");

/** The id of the demo link behind a channel row, or null for a real channel. */
export const demoLinkIdOf = (channel: Pick<ChannelRow, "id">) => (channel.id.startsWith(DEMO) ? channel.id.slice(DEMO.length) : null);

export const demoLinkEnded = (link: Pick<DemoLink, "revokedAt" | "expiresAt">) => Boolean(link.revokedAt) || (link.expiresAt !== null && link.expiresAt <= new Date());

export function demoChannel(link: DemoLink, origin: string): ChannelRow {
  return {
    id: `${DEMO}${link.id}`,
    organizationId: link.organizationId,
    workspaceId: link.workspaceId,
    employeeId: link.employeeId,
    kind: "web_chat",
    address: link.token,
    enabled: !demoLinkEnded(link),
    config: { greeting: DEFAULT_CHAT_GREETING, allowedOrigins: [origin.toLowerCase()], requireIdentity: false, calls: link.voice, appearance: {} },
    allowedTools: null,
    secret: link.secret,
    secretsSealed: null,
    createdBy: link.createdBy,
    createdAt: link.createdAt,
    updatedAt: link.createdAt,
  };
}

/** The platform's Twilio WhatsApp sandbox number (env), or null when the QR test is off. */
export const sandboxNumber = () => process.env.TWILIO_WHATSAPP_SANDBOX_NUMBER?.trim() || null;

/** A phone bound to an employee on the sandbox: a WhatsApp channel (id "sandbox:<session id>") sent from the sandbox number. */
export function sandboxChannel(session: WhatsAppSandboxSession): ChannelRow {
  const number = sandboxNumber() ?? "";
  return {
    id: `${SANDBOX}${session.id}`,
    organizationId: session.organizationId,
    workspaceId: session.workspaceId,
    employeeId: session.employeeId,
    kind: "whatsapp",
    address: number,
    enabled: session.expiresAt > new Date(),
    config: { provider: "twilio", number },
    allowedTools: null,
    secret: "",
    secretsSealed: null,
    createdBy: "sandbox",
    createdAt: session.expiresAt,
    updatedAt: session.expiresAt,
  };
}

/** The channel a stored `channelId` names: a real row, or a virtual one (`demo:<id>`, `sandbox:<id>`). */
export async function channelById(id: string): Promise<ChannelRow | null> {
  if (id.startsWith(SANDBOX)) {
    const session = await prisma.whatsAppSandboxSession.findUnique({ where: { id: id.slice(SANDBOX.length) } });
    return session ? sandboxChannel(session) : null;
  }
  if (id.startsWith(DEMO)) {
    const link = await prisma.demoLink.findUnique({ where: { id: id.slice(DEMO.length) } });
    return link ? demoChannel(link, dashboardOrigin()) : null;
  }
  return prisma.employeeChannel.findUnique({ where: { id } });
}

/** The web chat a widget key opens: a real `web_chat` channel by address, or a demo link (keys starting "dl_"). */
export async function webChatByKey(key: string): Promise<ChannelRow | null> {
  if (key.startsWith(DEMO_TOKEN_PREFIX)) {
    const link = await prisma.demoLink.findUnique({ where: { token: key } });
    return link ? demoChannel(link, dashboardOrigin()) : null;
  }
  return prisma.employeeChannel.findUnique({ where: { kind_address: { kind: "web_chat", address: key } } });
}

const DEMO_CONVERSATIONS_PER_IP_HOUR = 5;
/** shortcut: per process, so with several API instances a visitor gets 5 an hour on each; count in Redis/the database if abuse shows up. */
const ipHits = new Map<string, number[]>();

/** A visitor opens a demo chat: refuses past 5 new chats an hour from one IP. */
export async function checkDemoSession(channel: ChannelRow, ip: string) {
  const linkId = demoLinkIdOf(channel);
  if (!linkId) return;
  const now = Date.now();
  const hits = (ipHits.get(`${linkId}:${ip}`) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= DEMO_CONVERSATIONS_PER_IP_HOUR) throw httpError(429, DEMO_BUSY);
  ipHits.set(`${linkId}:${ip}`, [...hits, now]);
  if (ipHits.size > 5000) for (const [key, times] of ipHits) if (times.every((t) => now - t >= 3_600_000)) ipHits.delete(key);
}

/**
 * A visitor's first message would start a conversation: refuses past the link's conversations per UTC day. Counted here,
 * not when the session is issued, because sessions are free to mint and conversations are what cost.
 * shortcut: parallel first messages can pass the count together; lock per link if that matters.
 */
export async function checkDemoConversations(channel: ChannelRow) {
  const linkId = demoLinkIdOf(channel);
  if (!linkId) return;
  const link = await prisma.demoLink.findUniqueOrThrow({ where: { id: linkId }, select: { maxConversationsPerDay: true } });
  const today = await prisma.conversation.count({ where: { organizationId: channel.organizationId, demoLinkId: linkId, createdAt: { gte: startOfUtcDay() } } });
  if (today >= link.maxConversationsPerDay) throw httpError(429, DEMO_BUSY);
}

/** A visitor starts a browser call: refuses once the link's calls today (ended, plus the time live ones have run) add up to its minutes. */
export async function checkDemoCall(channel: ChannelRow) {
  const linkId = demoLinkIdOf(channel);
  if (!linkId) return;
  const link = await prisma.demoLink.findUniqueOrThrow({ where: { id: linkId }, select: { maxCallMinutesPerDay: true } });
  const where = { organizationId: channel.organizationId, workspaceId: channel.workspaceId, provider: "web", createdAt: { gte: startOfUtcDay() } };
  const [ended, live] = await Promise.all([
    prisma.call.aggregate({ where: { ...where, OR: [{ conversation: { demoLinkId: linkId } }, { metadata: { path: ["demoLinkId"], equals: linkId } }] }, _sum: { durationSec: true } }),
    prisma.call.findMany({ where: { ...where, status: { in: ["RINGING", "IN_PROGRESS"] }, metadata: { path: ["demoLinkId"], equals: linkId } }, select: { createdAt: true, answeredAt: true } }),
  ]);
  const now = Date.now();
  const running = live.reduce((sum, c) => sum + Math.max(0, Math.round((now - (c.answeredAt ?? c.createdAt).getTime()) / 1000)), 0);
  if ((ended._sum.durationSec ?? 0) + running >= link.maxCallMinutesPerDay * 60) throw httpError(429, DEMO_BUSY);
}

/**
 * The demo link a finished browser call counts against: only a web call, whose metadata (set by `webCall`) names a link
 * of the same organization and workspace. Metadata is the caller's own on other calls, so it is never trusted there.
 */
export async function demoLinkOfCall(call: { provider: string; organizationId: string; workspaceId: string; metadata: unknown }) {
  const id = (call.metadata as { demoLinkId?: unknown } | null)?.demoLinkId;
  if (call.provider !== "web" || typeof id !== "string") return null;
  const link = await prisma.demoLink.findFirst({ where: { id, organizationId: call.organizationId, workspaceId: call.workspaceId }, select: { id: true } });
  return link?.id ?? null;
}

const startOfUtcDay = () => new Date(new Date().toISOString().slice(0, 10));
