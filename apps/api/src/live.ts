// Real-time notifications for people in the dashboard: an event bus per workspace (shared.ts: through Redis when
// REDIS_URL is set, so every API instance sees every event), streamed to signed-in members as server-sent events,
// plus who is answering each conversation (for the web chat widget), copied to every instance the same way.
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, type Authenticate } from "./auth.ts";
import { localShared, type Broadcast, type LiveBus } from "./shared.ts";

export type { LiveBus } from "./shared.ts";

const workspaceParams = z.object({ workspaceId: z.string().min(1) });

/** Keeps idle connections (and proxies in between) open. */
const HEARTBEAT_MS = 25_000;
/** How long a typing ping counts as "typing". */
const TYPING_MS = 6_000;

/** An in-process bus (tests pass one to see what was published). */
export const liveBus = (): LiveBus => localShared().live;

export type Presence = ReturnType<typeof agentPresence>;

/** Which person answers a conversation, and whether they are typing, as the widget shows it. */
export function agentPresence(broadcast: Broadcast = localShared().broadcast) {
  const agents = new Map<string, { name: string; typingUntil: number }>();
  // Every change is applied on every instance, so the widget sees it whichever instance it asks.
  const send = broadcast<{ conversationId: string; name: string; typingUntil: number } | { conversationId: string; forget: true }>("presence", (msg) => {
    if ("forget" in msg) agents.delete(msg.conversationId);
    else agents.set(msg.conversationId, { name: msg.name || agents.get(msg.conversationId)?.name || "", typingUntil: msg.typingUntil });
  });
  return {
    /** Records the person's name; `typing` also marks them as typing for a few seconds. */
    touch(conversationId: string, name: string, typing: boolean) {
      send({ conversationId, name, typingUntil: typing ? Date.now() + TYPING_MS : 0 });
    },
    /** The person answering, or null when nobody has written from the dashboard since the API started. */
    of(conversationId: string): { name: string | null; typing: boolean } | null {
      const agent = agents.get(conversationId);
      return agent ? { name: agent.name || null, typing: agent.typingUntil > Date.now() } : null;
    },
    forget(conversationId: string) {
      send({ conversationId, forget: true });
    },
  };
}

/** How long a web chat visitor counts as online after the widget last asked for messages or sent one. */
const ONLINE_MS = 30_000;
/** While the visitor stays, the dashboard is told again this often: before the last "until" it was given runs out. */
const ONLINE_RENEW_MS = 20_000;

export type CustomerPresence = ReturnType<typeof customerPresence>;

/**
 * Which web chat visitors have the widget open, as "online until" times. The widget's requests mark them seen; the
 * dashboard is told when one comes online and every ONLINE_RENEW_MS while they stay, so between those nothing is sent.
 * Going offline sends nothing: the dashboard drops the dot when "until" passes.
 */
export function customerPresence(bus: LiveBus, broadcast: Broadcast = localShared().broadcast) {
  const visitors = new Map<string, { until: number; announced: number }>();
  const send = broadcast<{ conversationId: string; until: number; announced: number }>("customer-presence", (msg) => {
    visitors.set(msg.conversationId, { until: msg.until, announced: msg.announced });
  });
  return {
    seen(workspaceId: string, conversationId: string, now = Date.now()) {
      const known = visitors.get(conversationId);
      if (known && now - known.announced < ONLINE_RENEW_MS) return;
      for (const [id, v] of visitors) if (v.until < now) visitors.delete(id);
      const until = now + ONLINE_MS;
      send({ conversationId, until, announced: now });
      bus.publish(workspaceId, { type: "customer_presence", conversationId, until: new Date(until).toISOString() });
    },
    /** Until when the visitor counts as online, or null when they are not. */
    until(conversationId: string, now = Date.now()): string | null {
      const known = visitors.get(conversationId);
      return known && known.until > now ? new Date(known.until).toISOString() : null;
    },
  };
}

/** A stream ends after this long and the dashboard opens a new one, so someone removed or signed out stops hearing events. */
const STREAM_MS = 5 * 60_000;

export function liveRoutes(app: FastifyInstance, authenticate: Authenticate, bus: LiveBus, streamMs = STREAM_MS) {
  const { member, inWorkspace } = guards(authenticate);

  app.get("/workspaces/:workspaceId/events", async (req, reply) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);

    const stream = new Readable({ read() {} });
    const send = (data: string) => stream.push(data);
    send(": connected\n\n");
    const unsubscribe = bus.subscribe(scope.workspaceId, (event) => send(`data: ${JSON.stringify(event)}\n\n`));
    const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
    const end = setTimeout(() => stop(), streamMs);
    const stop = () => {
      clearInterval(heartbeat);
      clearTimeout(end);
      unsubscribe();
      stream.push(null);
    };
    req.raw.on("close", stop);
    return reply.header("content-type", "text/event-stream").header("cache-control", "no-cache").header("x-accel-buffering", "no").send(stream);
  });
}
