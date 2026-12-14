// Virtual channels: web chats that are not an EmployeeChannel row. A public demo link looks like a web_chat channel
// (id "demo:<link id>", address = its token) so the widget routes, message log and answering need no second path.
import { prisma, type DemoLink } from "@workforce/database";
import { DEFAULT_CHAT_GREETING, DEMO_BUSY } from "@workforce/shared";
import { httpError } from "../auth.ts";
import type { ChannelRow } from "./service.ts";

const DEMO = "demo:";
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
    createdBy: link.createdBy,
    createdAt: link.createdAt,
    updatedAt: link.createdAt,
  };
}

/** The channel a stored `channelId` names: a real row, or a virtual one (`demo:<id>`). */
export async function channelById(id: string): Promise<ChannelRow | null> {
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

/** A new visitor starts a demo chat: refuses past the link's conversations per UTC day, or 5 an hour from one IP. */
export async function checkDemoSession(channel: ChannelRow, ip: string) {
  const linkId = demoLinkIdOf(channel);
  if (!linkId) return;
  const link = await prisma.demoLink.findUniqueOrThrow({ where: { id: linkId }, select: { maxConversationsPerDay: true } });
  const today = await prisma.conversation.count({ where: { demoLinkId: linkId, createdAt: { gte: startOfUtcDay() } } });
  if (today >= link.maxConversationsPerDay) throw httpError(429, DEMO_BUSY);
  const now = Date.now();
  const hits = (ipHits.get(`${linkId}:${ip}`) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= DEMO_CONVERSATIONS_PER_IP_HOUR) throw httpError(429, DEMO_BUSY);
  ipHits.set(`${linkId}:${ip}`, [...hits, now]);
  if (ipHits.size > 5000) for (const [key, times] of ipHits) if (times.every((t) => now - t >= 3_600_000)) ipHits.delete(key);
}

/** A visitor starts a browser call: refuses once the link's calls today add up to its minutes. */
export async function checkDemoCall(channel: ChannelRow) {
  const linkId = demoLinkIdOf(channel);
  if (!linkId) return;
  const link = await prisma.demoLink.findUniqueOrThrow({ where: { id: linkId }, select: { maxCallMinutesPerDay: true } });
  const { _sum } = await prisma.call.aggregate({
    where: { provider: "web", createdAt: { gte: startOfUtcDay() }, OR: [{ conversation: { demoLinkId: linkId } }, { metadata: { path: ["demoLinkId"], equals: linkId } }] },
    _sum: { durationSec: true },
  });
  if ((_sum.durationSec ?? 0) >= link.maxCallMinutesPerDay * 60) throw httpError(429, DEMO_BUSY);
}

/** Marks a conversation as coming through the demo link (no-op on real channels). */
export async function tagDemoConversation(channel: ChannelRow, conversationId: string) {
  const linkId = demoLinkIdOf(channel);
  if (linkId) await prisma.conversation.updateMany({ where: { id: conversationId, demoLinkId: null }, data: { demoLinkId: linkId } });
}

const startOfUtcDay = () => new Date(new Date().toISOString().slice(0, 10));
