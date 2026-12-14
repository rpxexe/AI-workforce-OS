// The web chat widget: a script any website embeds, and the public endpoints it talks to.
//
//   <script src="<api>/widget.js" data-key="wc_..." async></script>
//   optional, to continue as a known customer: data-customer="+14155550100" data-customer-hash="<hex>"
//   where the hash is HMAC-SHA256(identity secret, customer), computed on the website's server.
//
// Visitors without a verified identity are anonymous ("visitor:<uuid>", kept in the browser), so a
// website can never claim someone else's phone number and read what the employee knows about them.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import { runTurn } from "@workforce/agent-runtime";
import { prisma, type Prisma } from "@workforce/database";
import { identifyCustomer } from "@workforce/memory";
import { channelConfigSchemas, chatMessageSchema, DEMO_ENDED, chatSessionSchema, normalizeCustomerId, widgetAppearanceSchema, type ChatStreamEvent } from "@workforce/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError } from "../auth.ts";
import { SUSPENDED_MESSAGE, suspended } from "../suspension.ts";
import type { CustomerPresence, Presence } from "../live.ts";
import type { WebCall } from "../voice/routes.ts";
import { checkDemoCall, demoLinkIdOf, checkDemoSession, DEMO_TOKEN_PREFIX, tagDemoConversation, webChatByKey } from "./virtual.ts";
import { liveEmployee, overLimit, recordMessage, updateMessage, RATE_LIMIT_PER_MINUTE, type ChannelService } from "./service.ts";

/** A script served to browsers, read again when the file changes: `node --watch` restarts only for imported modules, not this file. */
const scriptFile = (file: URL) => {
  let cached = { tag: "", body: "" };
  return () => {
    const { mtimeMs, size } = statSync(file);
    const tag = `"${mtimeMs.toString(36)}-${size.toString(36)}"`;
    if (tag !== cached.tag) cached = { tag, body: readFileSync(file, "utf8") };
    return cached;
  };
};
const widgetScript = scriptFile(new URL("./widget.js", import.meta.url));
const voiceClientScript = scriptFile(new URL("./voice-client.js", import.meta.url));
const SESSION_HOURS = 12;
const CALLS_PER_MINUTE = 3;
/** Live browser calls one chat's employee may have at once: visitor ids are free to mint, so the per-visitor limit alone does not bound cost. */
const LIVE_CALLS_PER_CHAT = 5;
const keyParams = z.object({ key: z.string().min(1).max(100) });

type Session = { c: string; u: string; x: string; e: number };

/** HMAC-SHA256 of the customer id with the channel's identity secret: what the website's server computes. */
export const identityHash = (secret: string, customer: string) => createHmac("sha256", secret).update(customer).digest("hex");

const mac = (secret: string, body: string) => createHmac("sha256", secret).update(`session:${body}`).digest("base64url");
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const signSession = (secret: string, session: Session) => {
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${body}.${mac(secret, body)}`;
};

const readSession = (secret: string, channelId: string, header: string | undefined): Session | null => {
  const [body = "", signature = ""] = (header ?? "").replace(/^Bearer /, "").split(".");
  if (!body || !same(signature, mac(secret, body))) return null;
  const session = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
  return session.c === channelId && session.e > Date.now() ? session : null;
};

/** The widget also gets tool progress (TurnEvent "tool"), which the other chat streams leave out. */
const frame = (event: ChatStreamEvent | { type: "tool"; tool: string; status: string }) => `data: ${JSON.stringify(event)}\n\n`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `visitors`: the widget's requests mark its visitor online, for the dot in the inbox. */
export function webChatRoutes(app: FastifyInstance, service: ChannelService, presence: Presence, visitors?: CustomerPresence, webCall?: WebCall) {
  /** The enabled web chat channel with this key, if the page asking is allowed to show it. */
  const channelFor = async (req: FastifyRequest) => {
    const { key } = keyParams.parse(req.params);
    const channel = await webChatByKey(key);
    if (!channel?.enabled) throw httpError(404, key.startsWith(DEMO_TOKEN_PREFIX) && channel ? DEMO_ENDED : "This chat is not available");
    const config = channelConfigSchemas.web_chat.parse(channel.config);
    // Stops other websites embedding the widget (and spending on it). Requests without an Origin are not from a browser page.
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const host = URL.canParse(origin) ? new URL(origin).host : null;
      if (host !== req.host && !config.allowedOrigins.includes(origin.toLowerCase()))
        throw httpError(403, "This website is not allowed to show this chat");
    }
    return { channel, config };
  };

  // Revalidated on each page load (a 304 when unchanged), so a new widget reaches websites at once.
  for (const [path, script] of [["/widget.js", widgetScript], ["/voice-client.js", voiceClientScript]] as const)
    app.get(path, async (req, reply) => {
      const { tag, body } = script();
      reply.header("cache-control", "public, no-cache").header("etag", tag);
      if (req.headers["if-none-match"] === tag) return reply.code(304).send();
      return reply.type("application/javascript; charset=utf-8").send(body);
    });

  // The widget's look, read on page load before any session (which only starts when the visitor opens the chat).
  app.get("/chat/:key/config", async (req, reply) => {
    const { channel, config } = await channelFor(req);
    const live = await liveEmployee(channel.employeeId);
    reply.header("cache-control", "public, max-age=60");
    return { name: live?.version.name ?? null, greeting: config.greeting, appearance: config.appearance, calls: config.calls };
  });

  // A page on the API that shows the widget, for trying the channel without a website.
  // ?look=<appearance JSON>: the dashboard's Customize preview (unsaved settings, a plain backdrop); &intro=1 replays the intro.
  app.get("/chat/:key/demo", async (req, reply) => {
    const { channel } = await channelFor(req);
    const query = z.object({ look: z.string().max(4000).optional(), intro: z.literal("1").optional() }).parse(req.query);
    if (query.look !== undefined) {
      let raw: unknown = null;
      try {
        raw = JSON.parse(query.look || "{}");
      } catch {
        // falls through to the 400 below
      }
      const look = widgetAppearanceSchema.safeParse(raw);
      if (!look.success) throw httpError(400, "Invalid preview settings");
      return reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Widget preview</title>
<style>html,body{margin:0;height:100%}body{background:repeating-linear-gradient(135deg,#e5e5e5 0 1px,#fafafa 1px 14px)}
@media (prefers-color-scheme:dark){body{background:repeating-linear-gradient(135deg,#262626 0 1px,#0a0a0a 1px 14px)}}</style></head><body>
<script src="/widget.js" data-key="${escapeHtml(channel.address)}" data-look="${escapeHtml(JSON.stringify(look.data))}" data-intro="${query.intro ? "replay" : "off"}" data-open="${query.intro ? "false" : "true"}" async></script></body></html>`);
    }
    const live = await liveEmployee(channel.employeeId);
    const name = escapeHtml(live?.version.name ?? "this employee");
    return reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat preview</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 16px;color:#1f2328;background:#f6f7f9}main{max-width:640px;margin:0 auto}
@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#151718}}</style></head>
<body><main><h1>Chat preview</h1><p>This page shows the web chat widget for ${name}${live ? "" : " (not published or paused: it will not answer)"}.
Each visitor is anonymous unless your website vouches for them.</p></main>
<script src="/widget.js" data-key="${escapeHtml(channel.address)}" data-open="true" async></script></body></html>`);
  });

  // Starts (or resumes) a visitor's chat: who they are, the greeting, and the conversation so far.
  app.post("/chat/:key/session", async (req) => {
    const { channel, config } = await channelFor(req);
    if (await suspended(channel.organizationId)) throw httpError(403, SUSPENDED_MESSAGE);
    const body = chatSessionSchema.parse(req.body ?? {});
    const live = await liveEmployee(channel.employeeId);
    if (!live) throw httpError(503, "No one is available to chat right now");

    let externalId: string;
    let visitorId: string | null = null;
    if (body.customer) {
      if (!body.customerHash || !same(body.customerHash, identityHash(channel.secret, body.customer)))
        throw httpError(403, "The visitor's identity could not be verified");
      externalId = normalizeCustomerId(body.customer);
    } else if (config.requireIdentity) throw httpError(403, "Sign in on this website to chat");
    else {
      visitorId = body.visitorId ?? randomUUID();
      externalId = `visitor:${visitorId}`;
    }
    const customerId = await identifyCustomer({ organizationId: channel.organizationId, workspaceId: channel.workspaceId }, externalId);
    const conversationId = await service.findConversation(channel, customerId);
    if (!conversationId) await checkDemoSession(channel, req.ip);
    const [history, conversation] = conversationId
      ? await Promise.all([
          prisma.conversationMessage.findMany({
            where: { conversationId },
            orderBy: { createdAt: "desc" },
            take: 50,
            select: { role: true, content: true, createdAt: true },
          }),
          prisma.conversation.findUnique({ where: { id: conversationId }, select: { status: true } }),
        ])
      : [[], null];
    return {
      token: signSession(channel.secret, { c: channel.id, u: customerId, x: externalId, e: Date.now() + SESSION_HOURS * 3_600_000 }),
      visitorId,
      verified: Boolean(body.customer),
      employee: { name: live.version.name },
      greeting: config.greeting,
      messages: history.reverse(),
      /** WAITING_FOR_HUMAN or HUMAN_ACTIVE: the widget polls for the agent's messages. */
      status: conversation?.status ?? "AI_ACTIVE",
    };
  });

  // A person answers the visitor from the inbox: the widget asks for their messages while the conversation is with people.
  app.get("/chat/:key/messages", async (req) => {
    const { channel } = await channelFor(req);
    const session = readSession(channel.secret, channel.id, req.headers.authorization);
    if (!session) throw httpError(401, "Your chat session has expired. Reload the page to continue.");
    const { after } = z.object({ after: z.iso.datetime() }).parse(req.query);
    const conversationId = await service.findConversation(channel, session.u);
    if (!conversationId) return { status: "AI_ACTIVE", messages: [], agent: null };
    visitors?.seen(channel.workspaceId, conversationId);
    const [conversation, messages] = await Promise.all([
      prisma.conversation.findUnique({ where: { id: conversationId }, select: { status: true } }),
      prisma.conversationMessage.findMany({
        where: { conversationId, role: "AGENT", createdAt: { gt: new Date(after) } },
        orderBy: { createdAt: "asc" },
        take: 50,
        select: { role: true, content: true, createdAt: true },
      }),
    ]);
    // The person answering (first name and whether they are typing), once they have written or typed in the inbox.
    return { status: conversation?.status ?? "AI_ACTIVE", messages, agent: presence.of(conversationId) };
  });

  // A browser call: the widget's Call button. Same origin, session and rate limit as a message; the call itself is
  // set up by the voice routes (plan minutes, suspension) and the browser then opens the media stream they name.
  for (const prefix of ["/chat", "/widget"])
    app.post(`${prefix}/:key/call`, async (req) => {
      const { channel, config } = await channelFor(req);
      if (!config.calls || !webCall) throw httpError(403, "Voice calls are not turned on for this chat");
      const session = readSession(channel.secret, channel.id, req.headers.authorization);
      if (!session) throw httpError(401, "Your chat session has expired. Reload the page to continue.");
      await checkDemoCall(channel);
      // Calls write no channel messages, so `overLimit` cannot see them: count this visitor's recent calls instead.
      const from = `web:${session.x.replace(/^visitor:/, "")}`;
      const scope = { organizationId: channel.organizationId, workspaceId: channel.workspaceId, provider: "web" };
      // Checked inside the call's own transaction, under its lock: a burst of parallel requests is counted one by one.
      const limit = async (tx: Prisma.TransactionClient) => {
        const recent = await tx.call.count({ where: { ...scope, from, createdAt: { gte: new Date(Date.now() - 60_000) } } });
        if (recent >= CALLS_PER_MINUTE) throw httpError(429, "You are calling too quickly. Wait a minute and try again.");
        const live = await tx.call.count({ where: { ...scope, employeeId: channel.employeeId, status: { in: ["RINGING", "IN_PROGRESS"] } } });
        if (live >= LIVE_CALLS_PER_CHAT) throw httpError(429, "Too many calls are in progress right now. Try again in a few minutes.");
      };
      // Visitors the website vouches for are their customer; anonymous ones stay anonymous.
      const known = !session.x.startsWith("visitor:");
      return webCall(channel, channel.employeeId, { version: "published", from, customerId: known ? session.u : null, limit, metadata: demoLinkIdOf(channel) ? { demoLinkId: demoLinkIdOf(channel) } : undefined });
    });

  // One visitor message; the reply streams back as server-sent events, like test chat.
  app.post("/chat/:key/messages", async (req, reply) => {
    const { channel } = await channelFor(req);
    const session = readSession(channel.secret, channel.id, req.headers.authorization);
    if (!session) throw httpError(401, "Your chat session has expired. Reload the page to continue.");
    const { message } = chatMessageSchema.parse(req.body);
    const live = await liveEmployee(channel.employeeId, session.x);
    if (!live) throw httpError(503, "No one is available to chat right now");
    const startedAt = Date.now();

    const base = {
      organizationId: channel.organizationId,
      workspaceId: channel.workspaceId,
      employeeId: channel.employeeId,
      channelId: channel.id,
      channel: "web_chat",
      customerId: session.u,
    };
    const inbound = await recordMessage(req.log, { ...base, direction: "INBOUND", status: "RECEIVED", from: session.x, to: channel.address, text: message });
    const mark = async (data: Parameters<typeof updateMessage>[2]) => inbound && updateMessage(req.log, inbound.id, data);
    if (await overLimit(channel.id, session.x)) {
      await mark({ status: "REJECTED", error: `Rate limited: more than ${RATE_LIMIT_PER_MINUTE} messages in a minute` });
      throw httpError(429, "You are sending messages too quickly. Wait a minute and try again.");
    }
    const conversationId = await service.findConversation(channel, session.u);
    if (conversationId) visitors?.seen(channel.workspaceId, conversationId);
    let input: ReturnType<ChannelService["turnInput"]>;
    try {
      input = service.turnInput(channel, live, session.u, conversationId);
    } catch (err) {
      req.log.error(err, "AI provider is misconfigured");
      await mark({ status: "FAILED", error: "The AI provider is not configured correctly on the server" });
      throw httpError(503, "The chat is not available right now");
    }

    const gone = new AbortController();
    reply.raw.on("close", () => gone.abort());
    const events = async function* () {
      let text = "";
      let ended = false;
      for await (const event of runTurn({ ...input, userMessage: message, signal: gone.signal })) {
        if (event.type === "text") {
          text += event.text;
          yield frame(event);
        } else if (event.type === "tool") {
          yield frame(event);
        } else if (event.type === "held") {
          ended = true;
          await mark({ status: "HELD", conversationId: event.conversation.id });
          await tagDemoConversation(channel, event.conversation.id);
          yield frame(event);
        } else if (event.type === "done") {
          ended = true;
          await mark({ status: "ANSWERED", conversationId: event.conversation.id });
          await tagDemoConversation(channel, event.conversation.id);
          await recordMessage(req.log, {
            ...base,
            direction: "OUTBOUND",
            status: "SENT",
            conversationId: event.conversation.id,
            from: channel.address,
            to: session.x,
            text,
            attempts: 1,
            latencyMs: Date.now() - startedAt,
          });
          yield frame(event);
        } else {
          ended = true;
          req.log.error({ err: event.cause, kind: event.kind }, "Web chat turn failed");
          await mark({ status: "FAILED", error: event.message });
          yield frame({ type: "error", error: event.message });
        }
      }
      // The visitor left mid-reply: runTurn saved nothing.
      if (!ended && gone.signal.aborted) await mark({ status: "FAILED", error: "The visitor left before the reply finished" });
    };
    return reply.header("content-type", "text/event-stream").header("cache-control", "no-cache").send(Readable.from(events()));
  });
}
