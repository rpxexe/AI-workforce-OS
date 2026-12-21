// The channel pipeline. Every messaging channel ends up here, in the common model:
//
//   InboundMessage -> audit row (deduplicated) -> one at a time per customer -> customer (memory)
//   -> conversation (continued or new) -> files read -> runTurn (the published employee)
//   -> reply split to the channel's limits -> ChannelSender -> audit rows with delivery state
//
// Like voice, channels have no logic of their own for answers: `runTurn` writes every reply.
import { ROLLOUT_INCLUDE, runTurn, servedVersion, type HandoffNotice, type HeldNotice, type SavedNotice, type TurnInput } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { ChannelError, splitText, taggedAddress, type ChannelSender, type DeliveryUpdate, type InboundMessage, type OutboundMedia, type WhatsAppProvider, type WhatsAppTemplateSend } from "@workforce/channels";
import { prisma, type Prisma } from "@workforce/database";
import { parseDocument } from "@workforce/knowledge";
import type { MemoryService } from "@workforce/memory";
import {
  CHANNEL_CAPABILITIES,
  knowledgeKindOf,
  MAX_UPLOAD_BYTES,
  optOutKeyword,
  type ChannelKind,
  type ChannelMedia,
  type ChannelMessageStatus,
  type KnowledgeKind,
  type TemplateCategory,
  type UsageLimiter,
  type WhatsAppProviderName,
} from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import type { TelephonyProvider } from "@workforce/telephony";
import { toolRegistry, type ToolExecutor } from "@workforce/tools";
import type { FastifyBaseLogger } from "fastify";
import { broadcastDelivery, broadcastReplied } from "../broadcast-sweep.ts";
import { configOf } from "../employees.ts";
import { optedOut } from "../opt-outs.ts";
import { suspended } from "../suspension.ts";
import { billedChannel, listedCategory } from "../whatsapp-templates-list.ts";
import { smsChannelSender } from "./sms.ts";
import { channelById, demoLinkIdOf } from "./virtual.ts";

export type Ai = {
  /** A provider bound to a route (tenant and task): the model router. */
  provider: (route: Route) => AIProvider;
  embedder: () => EmbeddingProvider;
  /** Customer memory for a tenant; extraction runs on the tenant's "memory" model. */
  memory: (scope: { organizationId: string; workspaceId: string }) => MemoryService;
  tools: ToolExecutor;
  timeoutMs: number;
  /** Tells people about a handoff a turn started. */
  onHandoff?: (notice: HandoffNotice) => void;
  onHeld?: (notice: HeldNotice) => void;
  onSaved?: (notice: SavedNotice) => void;
  /** Plan limits (Phase 16); absent in apps without billing. */
  planLimits?: UsageLimiter;
};

export type ChannelRow = Prisma.EmployeeChannelGetPayload<object>;

/** A conversation on a chat channel continues while the customer writes again within this long (WhatsApp's own service window). */
export const SESSION_MS = 24 * 60 * 60_000;
/** Inbound messages per customer per channel per minute; more are logged and not answered. */
export const RATE_LIMIT_PER_MINUTE = 20;
/** Characters of a document the customer sends that the employee reads. */
const DOCUMENT_CHARS = 8000;
/** WhatsApp's longest caption on an image, video or document. */
const CAPTION_MAX = 1024;

const LINES = {
  apology: "Sorry, I had trouble answering that. Please try again in a moment.",
  stopped: "You're unsubscribed and won't get more messages from us. Reply START to subscribe again.",
  started: "You're subscribed again.",
  unsupported: "Sorry, I can only read text, voice messages and documents here. Could you write your question instead?",
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Which provider carries a WhatsApp channel (settings saved before providers existed are Meta's). */
export const whatsappProviderOf = (channel: ChannelRow) => ((channel.config as { provider?: string }).provider ?? "meta") as WhatsAppProviderName;

/** Documents sent without a file name (Twilio, Telnyx) are recognised by their type. */
const DOCUMENT_KINDS: Record<string, KnowledgeKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/markdown": "md",
  "text/html": "html",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/**
 * The version that answers this customer (the published one, or a rollout's candidate for its share of
 * customers) and what it works with, or null when the employee does not answer customers.
 */
export async function liveEmployee(employeeId: string, customer?: string) {
  const employee = await prisma.aiEmployee.findUnique({
    where: { id: employeeId },
    include: { publishedVersion: true, knowledgeSources: { select: { sourceId: true } }, tools: { select: { tool: true, config: true } }, ...ROLLOUT_INCLUDE },
  });
  if (employee?.status !== "ACTIVE" || !employee.publishedVersion) return null;
  return {
    version: servedVersion(employee.publishedVersion, employee.activeRollout, customer),
    sourceIds: employee.knowledgeSources.map((k) => k.sourceId),
    tools: employee.tools.map((t) => t.tool),
    toolConfigs: Object.fromEntries(employee.tools.map((t) => [t.tool, t.config])),
  };
}
export type LiveEmployee = NonNullable<Awaited<ReturnType<typeof liveEmployee>>>;

/** Writes one audit row; a failure is logged, never thrown, so logging cannot break a reply. */
export async function recordMessage(log: FastifyBaseLogger, data: Prisma.ChannelMessageUncheckedCreateInput) {
  log.info(
    { channel: data.channel, direction: data.direction, status: data.status, employeeId: data.employeeId, latencyMs: data.latencyMs },
    "channel message",
  );
  return prisma.channelMessage.create({ data, select: { id: true } }).catch((err: unknown) => {
    log.error({ err }, "Recording a channel message failed");
    return null;
  });
}

export async function updateMessage(log: FastifyBaseLogger, id: string, data: Prisma.ChannelMessageUncheckedUpdateInput) {
  if (data.status) log.info({ messageId: id, status: data.status, error: data.error }, "channel message");
  await prisma.channelMessage.update({ where: { id }, data }).catch((err: unknown) => log.error({ err }, "Updating a channel message failed"));
}

/** Whether the customer has sent more than the limit on this channel in the last minute (this message included). */
export async function overLimit(channelId: string, customerFrom: string) {
  const recent = await prisma.channelMessage.count({
    where: { channelId, from: customerFrom, direction: "INBOUND", createdAt: { gte: new Date(Date.now() - 60_000) } },
  });
  return recent > RATE_LIMIT_PER_MINUTE;
}

const RANK: Partial<Record<ChannelMessageStatus, number>> = { PENDING: 0, SENT: 1, DELIVERED: 2, READ: 3 };

export function channelService(deps: {
  ai: Ai;
  /** Speech recognition for an employee's voice notes (Phase 14: employee, organization default, platform). */
  stt: (scope: { organizationId: string; workspaceId: string; employeeId: string }) => Promise<STTProvider | null>;
  /** The provider carrying a WhatsApp channel's number: its connection (`config.connectionId`) or the platform's account. */
  whatsapp: (channel: ChannelRow) => Promise<WhatsAppProvider | null>;
  /** The sender of an employee's email replies (Phase 14 resolution; test mode when nothing is configured). */
  email: (scope: { organizationId: string; workspaceId: string; employeeId: string }) => Promise<ChannelSender>;
  /** The telephony provider carrying a phone number (its connection, or the platform's account): sends SMS replies. */
  telephony: (name: string, connectionId: string | null) => Promise<TelephonyProvider>;
  log: FastifyBaseLogger;
  /** Queues the answering of a recorded message (a background job). Jobs with the same `queueKey` run one at a time, in order. */
  enqueue: (job: { messageId: string; queueKey: string }) => Promise<void>;
}) {
  const { ai, log } = deps;
  /** The provider carrying a WhatsApp channel's number, if its credentials are known. */
  const whatsappOf = (channel: ChannelRow) => deps.whatsapp(channel).catch(() => null);
  const employeeScope = (channel: ChannelRow) => ({ organizationId: channel.organizationId, workspaceId: channel.workspaceId, employeeId: channel.employeeId });

  /** The conversation a new message on `channel` belongs to: the customer's recent one, or none (start a new one). */
  const findConversation = async (channel: ChannelRow, customerId: string, thread: Pick<InboundMessage, "inReplyTo" | "threadTag"> = {}) => {
    if (channel.kind === "email") {
      // Email threads continue when the customer replies to one of our emails, however long after: our replies
      // go out with Reply-To support+<conversation id>@..., and the test-mode hook matches In-Reply-To.
      const { inReplyTo, threadTag } = thread;
      if (threadTag) {
        const tagged = await prisma.conversation.findFirst({
          where: { id: threadTag, employeeId: channel.employeeId, channel: "email", customer: { customerId } },
          select: { id: true },
        });
        if (tagged) return tagged.id;
      }
      if (!inReplyTo) return undefined;
      const sent = await prisma.channelMessage.findFirst({
        where: { channelId: channel.id, direction: "OUTBOUND", providerMessageId: inReplyTo, customerId },
        select: { conversationId: true },
      });
      return sent?.conversationId ?? undefined;
    }
    const recent = await prisma.conversation.findFirst({
      where: {
        organizationId: channel.organizationId,
        workspaceId: channel.workspaceId,
        employeeId: channel.employeeId,
        channel: channel.kind,
        // A demo link's chats stay apart from the employee's real web chat, and the other way round.
        demoLinkId: demoLinkIdOf(channel),
        customer: { customerId },
        updatedAt: { gte: new Date(Date.now() - SESSION_MS) },
      },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    });
    return recent?.id;
  };

  /** Everything `runTurn` needs to answer `customerId` on `channel`, except the message. Throws if the AI provider is not configured. */
  const turnInput = (channel: ChannelRow, live: LiveEmployee, customerId: string, conversationId: string | undefined) => {
    const tenant = { organizationId: channel.organizationId, workspaceId: channel.workspaceId };
    const provider = ai.provider({ ...tenant, employeeId: channel.employeeId, task: "chat" });
    // The channel may allow fewer tools than are granted; the executor refuses any other.
    const allowed = channel.allowedTools as string[] | null;
    const specs = toolRegistry.specs(live.tools.filter((t) => !allowed || allowed.includes(t)), live.toolConfigs);
    return {
      provider,
      organizationId: channel.organizationId,
      workspaceId: channel.workspaceId,
      employeeId: channel.employeeId,
      userId: channel.kind,
      employee: configOf(live.version),
      employeeVersion: live.version.number,
      conversationId,
      knowledge: live.sourceIds.length > 0 ? { embedder: ai.embedder(), sourceIds: live.sourceIds } : undefined,
      customer: {
        id: customerId,
        memory: ai.memory(tenant),
        onError: (err: unknown) => log.error({ err, channel: channel.kind }, "Updating customer memory failed"),
      },
      tools: specs.length > 0 ? { executor: ai.tools, specs } : undefined,
      channel: channel.kind,
      demoLinkId: demoLinkIdOf(channel) ?? undefined,
      timeoutMs: ai.timeoutMs,
      onHandoff: ai.onHandoff,
      onHeld: ai.onHeld,
      onSaved: ai.onSaved,
      planLimits: ai.planLimits,
    } satisfies Omit<TurnInput, "userMessage">;
  };

  /** Turns the files in a message into text the employee can read: voice notes transcribed, documents extracted, the rest described. */
  const readMedia = async (channel: ChannelRow, inbound: InboundMessage, language: string, keyterms: string[]) => {
    const provider = await whatsappOf(channel);
    const stt = inbound.media.some((m) => m.kind === "audio") ? await deps.stt(employeeScope(channel)) : null;
    const parts: string[] = [];
    const media: ChannelMedia[] = [];
    for (const m of inbound.media) {
      const record: ChannelMedia = { kind: m.kind, mimeType: m.mimeType, ...(m.filename && { filename: m.filename }), ...(m.caption && { caption: m.caption }) };
      const caption = m.caption ? ` with the caption "${m.caption}"` : "";
      const kind = m.filename ? knowledgeKindOf(m.filename) : DOCUMENT_KINDS[m.mimeType.split(";")[0]?.trim() ?? ""];
      try {
        if (!provider) throw new Error(`The ${whatsappProviderOf(channel)} WhatsApp provider is not configured`);
        if (m.kind === "audio") {
          if (!stt?.transcribe) {
            record.note = "Not transcribed: no speech recognition is configured (Settings, or DEEPGRAM_API_KEY)";
            parts.push(`[The customer sent a voice message${caption}, which you cannot listen to.]`);
          } else {
            const file = await provider.downloadMedia(m, channel.address, MAX_UPLOAD_BYTES);
            record.sizeBytes = file.data.length;
            const transcript = await stt.transcribe(file.data, { mimeType: file.mimeType, language, keyterms });
            record.note = transcript ? `Transcript: ${transcript}` : "No words were heard";
            parts.push(transcript ? `[Voice message${caption}, transcribed]: ${transcript}` : "[The customer sent a voice message with no audible words.]");
          }
        } else if (m.kind === "document" && kind) {
          const file = await provider.downloadMedia(m, channel.address, MAX_UPLOAD_BYTES);
          record.sizeBytes = file.data.length;
          const text = (await parseDocument(kind, file.data)).map((s) => [s.header, s.text].filter(Boolean).join("\n")).join("\n\n").trim();
          const shown = text.slice(0, DOCUMENT_CHARS);
          record.note = `Read ${text.length} characters`;
          parts.push(
            `[The customer sent the document "${m.filename}"${caption}. Its text${shown.length < text.length ? " (beginning only)" : ""}:]\n${shown || "(no text found)"}`,
          );
        } else {
          // shortcut: images and videos are described, not seen; pass them to a vision model when the providers take images
          record.note = "Not read: the employee cannot see this kind of file";
          parts.push(`[The customer sent ${m.kind === "image" ? "an image" : `a ${m.kind}`}${m.filename ? ` named "${m.filename}"` : ""}${caption}, which you cannot see.]`);
        }
      } catch (err) {
        record.note = `Could not be read: ${errorText(err)}`;
        parts.push(`[The customer sent a ${m.kind}${caption} that could not be opened.]`);
      }
      media.push(record);
    }
    return { text: media.length > 0 ? parts.join("\n") : inbound.text, media };
  };

  const senderFor = async (channel: ChannelRow): Promise<ChannelSender | null> =>
    channel.kind === "whatsapp"
      ? await whatsappOf(channel)
      : channel.kind === "email"
        ? await deps.email(employeeScope(channel))
        : channel.kind === "sms"
          ? smsChannelSender(channel, deps.telephony)
          : null;

  /** Sends a reply (split to the channel's limit) and records each part with its delivery state. Stops at the first failure, which it returns. */
  const send = async (
    channel: ChannelRow,
    to: string,
    text: string,
    context: { customerId: string; conversationId?: string; startedAt: number; subject?: string; inReplyTo?: string; fromName?: string; template?: WhatsAppTemplateSend; /** The template's category as the provider lists it (broadcasts checked it at create); else looked up here. */ templateCategory?: TemplateCategory; /** The STOP confirmation itself goes to an opted-out number. */ confirmation?: boolean; /** WhatsApp only: a file by public link, with `text` as its caption. */ media?: OutboundMedia; /** Gets the id of each logged ChannelMessage (broadcasts link their recipient to it). */ onRecorded?: (id: string) => void },
  ) => {
    if (channel.kind === "sms" && !context.confirmation && (await optedOut(channel.organizationId, to, "sms"))) return "The customer has opted out of SMS";
    if (channel.kind === "whatsapp" && context.template && !context.confirmation && (await optedOut(channel.organizationId, to, "whatsapp")))
      return "The customer has opted out of WhatsApp messages from this business";
    const sender = await senderFor(channel);
    // What the meter bills a platform-number template at: the provider's category, marketing (the highest) when unknown.
    const templateCategory =
      channel.kind === "whatsapp" && context.template && billedChannel(channel)
        ? (context.templateCategory ?? (await listedCategory(channel, sender as WhatsAppProvider | null, context.template)) ?? "marketing")
        : undefined;
    if (context.media && channel.kind !== "whatsapp") return "Files can only be sent on WhatsApp";
    // A template is one message whatever its length: WhatsApp fills it in from the approved text. A file carries the text as
    // its caption when it fits (1024 characters; audio takes none), else the text follows in its own messages.
    const media = context.template ? undefined : context.media;
    const chunks = (t: string) => splitText(t, CHANNEL_CAPABILITIES[channel.kind as ChannelKind]?.maxChars ?? null);
    let parts: string[];
    if (context.template) parts = [text];
    else if (media && media.kind !== "audio" && text.length <= CAPTION_MAX) parts = [text]; // the file with its caption
    else if (media) parts = ["", ...(text ? chunks(text) : [])]; // the file alone, then the text
    else parts = chunks(text);
    for (const [index, part] of parts.entries()) {
      const file = index === 0 ? media : undefined;
      const row = await recordMessage(log, {
        organizationId: channel.organizationId,
        workspaceId: channel.workspaceId,
        employeeId: channel.employeeId,
        channelId: channel.id,
        channel: channel.kind,
        direction: "OUTBOUND",
        status: "PENDING",
        customerId: context.customerId,
        conversationId: context.conversationId,
        from: channel.address,
        to,
        text: part,
        template: context.template?.name,
        templateCategory,
        ...(file && { media: [{ kind: file.kind, mimeType: "", ...(file.filename && { filename: file.filename }), note: `Sent from ${file.url}` }] }),
      });
      if (row) context.onRecorded?.(row.id);
      try {
        if (!sender) throw new ChannelError(`The ${channel.kind === "whatsapp" ? `${whatsappProviderOf(channel)} WhatsApp provider` : channel.kind} is not configured on the server`);
        const sent = await sender.send({
          address: channel.address,
          to,
          text: part,
          subject: context.subject,
          inReplyTo: context.inReplyTo,
          fromName: context.fromName,
          ...(context.template && { template: context.template }),
          ...(file && { media: file }),
          ...(channel.kind === "email" && context.conversationId && { replyTo: taggedAddress(channel.address, context.conversationId) }),
          idempotencyKey: row?.id,
        });
        if (row)
          await updateMessage(log, row.id, {
            status: "SENT",
            providerMessageId: sent.providerMessageId,
            attempts: sent.attempts,
            latencyMs: Date.now() - context.startedAt,
          });
      } catch (err) {
        log.error({ err, channel: channel.kind }, "Sending a reply failed");
        if (row) await updateMessage(log, row.id, { status: "FAILED", error: errorText(err), attempts: err instanceof ChannelError ? err.attempts : 1 });
        return errorText(err);
      }
    }
    return null;
  };

  /** Answers one inbound message. Runs one at a time per customer and channel, so replies keep their order. */
  const answer = async (channel: ChannelRow, inbound: InboundMessage, rowId: string) => {
    const startedAt = Date.now();
    const scope = { organizationId: channel.organizationId, workspaceId: channel.workspaceId };
    const reject = (error: string) => updateMessage(log, rowId, { status: "REJECTED", error });

    // Phase 19: verified and logged, never answered; the provider still gets its 200.
    if (await suspended(channel.organizationId)) return reject("organization suspended");
    // STOP and START are recorded even when the channel is off or the customer is rate limited, and honoured
    // for a paused employee. A WhatsApp STOP only blocks broadcasts and template sends; free-form messages are still answered.
    const keyword = channel.kind === "sms" || channel.kind === "whatsapp" ? optOutKeyword(inbound.text, channel.kind) : null;
    if (keyword) {
      const key = { organizationId: channel.organizationId, phone: inbound.from, channel: channel.kind };
      if (keyword === "stop") await prisma.optOut.upsert({ where: { organizationId_phone_channel: key }, create: { ...key, sourceMessageId: rowId }, update: {} });
      else await prisma.optOut.deleteMany({ where: key });
    }
    if (!channel.enabled) return reject("The channel is turned off");
    if (await overLimit(channel.id, inbound.from)) return reject(`Rate limited: more than ${RATE_LIMIT_PER_MINUTE} messages in a minute`);
    if (keyword) {
      const customerId = await ai.memory(scope).identify(scope, inbound.from);
      const failed = await send(channel, inbound.from, keyword === "stop" ? LINES.stopped : LINES.started, { customerId, startedAt, confirmation: true });
      return updateMessage(log, rowId, failed ? { customerId, status: "FAILED", error: failed } : { customerId, status: "ANSWERED" });
    }
    if (channel.kind === "sms" && (await optedOut(channel.organizationId, inbound.from, "sms"))) return reject("opted out");
    const live = await liveEmployee(channel.employeeId, inbound.from);
    if (!live) return reject("The employee is not published, or is paused");

    const customerId = await ai.memory(scope).identify(scope, inbound.from);
    await updateMessage(log, rowId, { customerId });
    if (channel.kind === "whatsapp")
      void whatsappOf(channel).then((provider) =>
        provider?.markRead?.(channel.address, inbound.providerMessageId).catch((err: unknown) => log.warn({ err }, "Marking a WhatsApp message read failed")),
      );

    const subject = inbound.subject !== undefined ? (/^re:/i.test(inbound.subject) ? inbound.subject : `Re: ${inbound.subject}`.trim()) : undefined;
    const reply = { customerId, startedAt, subject, inReplyTo: inbound.channel === "email" ? inbound.providerMessageId : undefined, fromName: live.version.name };
    // The inbound row settles last, after any reply is handed to the channel: RECEIVED means "still being answered".
    if (inbound.unsupported) {
      await send(channel, inbound.from, LINES.unsupported, reply);
      return reject(`Unsupported message type: ${inbound.unsupported}`);
    }
    const { text, media } = await readMedia(channel, inbound, live.version.language, configOf(live.version).calls.keyterms);
    if (media.length > 0) await updateMessage(log, rowId, { media: media as Prisma.InputJsonValue });
    if (!text.trim()) return reject("The message was empty");

    const conversationId = await findConversation(channel, customerId, inbound);
    let input: ReturnType<typeof turnInput>;
    try {
      input = turnInput(channel, live, customerId, conversationId);
    } catch (err) {
      log.error({ err }, "AI provider is misconfigured");
      return updateMessage(log, rowId, { status: "FAILED", error: "The AI provider is not configured correctly on the server" });
    }
    let replyText = "";
    for await (const event of runTurn({ ...input, userMessage: text })) {
      if (event.type === "text") replyText += event.text;
      else if (event.type === "held") {
        // A person has this conversation: they answer from the inbox.
        return updateMessage(log, rowId, { status: "HELD", conversationId: event.conversation.id });
      } else if (event.type === "done") {
        await send(channel, inbound.from, replyText, { ...reply, conversationId: event.conversation.id });
        return updateMessage(log, rowId, { status: "ANSWERED", conversationId: event.conversation.id });
      } else if (event.type === "error") {
        log.error({ err: event.cause, kind: event.kind, channel: channel.kind }, "Channel turn failed");
        await send(channel, inbound.from, LINES.apology, { ...reply, conversationId });
        return updateMessage(log, rowId, { status: "FAILED", error: event.message });
      }
    }
  };

  return {
    findConversation,
    send,
    turnInput,

    /**
     * Delivers a human agent's message to the customer on the conversation's channel. Web chat and test
     * chat read it from the conversation, so there is nothing to send. Returns the error if sending failed.
     */
    async deliverAgentMessage(
      conversation: { id: string; employeeId: string; channel: string; title: string; customerId: string; to: string; fromName: string; demoLinkId?: string | null },
      text: string,
      media?: OutboundMedia,
    ) {
      // Test chat and the public API read it from the conversation (the API also through the message.sent webhook).
      // Demo links have no EmployeeChannel and are for trying the employee: people do not reply in them.
      if (conversation.demoLinkId) return "Agents cannot reply in demo chats";
      if (conversation.channel === "test" || conversation.channel === "api") return null;
      const channel = await prisma.employeeChannel.findUnique({ where: { employeeId_kind: { employeeId: conversation.employeeId, kind: conversation.channel } } });
      if (!channel) return `The employee no longer has a ${conversation.channel} channel`;
      const context = { customerId: conversation.customerId, conversationId: conversation.id, startedAt: Date.now() };
      if (channel.kind === "web_chat") {
        await recordMessage(log, {
          organizationId: channel.organizationId,
          workspaceId: channel.workspaceId,
          employeeId: channel.employeeId,
          channelId: channel.id,
          channel: channel.kind,
          direction: "OUTBOUND",
          status: "SENT",
          customerId: conversation.customerId,
          conversationId: conversation.id,
          from: channel.address,
          to: conversation.to,
          text,
          attempts: 1,
        });
        return null;
      }
      return send(channel, conversation.to, text, {
        ...context,
        media,
        fromName: conversation.fromName,
        ...(channel.kind === "email" && { subject: /^re:/i.test(conversation.title) ? conversation.title : `Re: ${conversation.title}` }),
      });
    },

    /**
     * Takes an inbound message for `channel`: records it (a message seen before is ignored, since
     * providers retry webhooks) and queues the job that answers it.
     */
    async receive(channel: ChannelRow, inbound: InboundMessage) {
      const { count } = await prisma.channelMessage.createMany({
        data: [
          {
            organizationId: channel.organizationId,
            workspaceId: channel.workspaceId,
            employeeId: channel.employeeId,
            channelId: channel.id,
            channel: channel.kind,
            direction: "INBOUND",
            status: "RECEIVED",
            providerMessageId: inbound.providerMessageId,
            from: inbound.from,
            to: channel.address,
            text: inbound.text,
            ...(inbound.media.length > 0 && { media: inbound.media.map(({ kind, mimeType, filename, caption }) => ({ kind, mimeType, filename, caption })) }),
            payload: inbound as unknown as Prisma.InputJsonValue,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return log.info({ providerMessageId: inbound.providerMessageId }, "Duplicate channel message ignored");
      if (channel.kind === "whatsapp") await broadcastReplied(channel, inbound.from).catch((err: unknown) => log.error({ err }, "Marking a broadcast replied failed"));
      const row = await prisma.channelMessage.findUniqueOrThrow({
        where: { channelId_direction_providerMessageId: { channelId: channel.id, direction: "INBOUND", providerMessageId: inbound.providerMessageId } },
        select: { id: true },
      });
      log.info({ channel: channel.kind, direction: "INBOUND", status: "RECEIVED", employeeId: channel.employeeId }, "channel message");
      await deps.enqueue({ messageId: row.id, queueKey: `${channel.id}:${inbound.from}` });
    },

    /**
     * The background job: answers a recorded inbound message. Only a message still RECEIVED is
     * answered, so a job delivered twice does not answer twice.
     */
    async answerRecorded(messageId: string) {
      const row = await prisma.channelMessage.findUnique({ where: { id: messageId } });
      if (!row || row.status !== "RECEIVED" || !row.channelId || !row.payload) return;
      const channel = await channelById(row.channelId);
      if (!channel) return updateMessage(log, row.id, { status: "REJECTED", error: "The channel was removed" });
      const inbound = row.payload as unknown as InboundMessage;
      await answer(channel, { ...inbound, receivedAt: new Date(inbound.receivedAt) }, row.id);
    },

    /** A delivery receipt. States only move forward (receipts can arrive out of order); FAILED always wins. */
    async delivery(channel: ChannelKind, update: DeliveryUpdate) {
      const where = { channel, direction: "OUTBOUND" as const, providerMessageId: update.providerMessageId };
      // Broadcast recipients follow their message (WhatsApp only sends broadcasts).
      const broadcastSends = async () =>
        channel === "whatsapp" ? (await prisma.channelMessage.findMany({ where, select: { id: true } })).map((m) => m.id) : [];
      if (update.status === "FAILED") {
        await prisma.channelMessage.updateMany({ where: { ...where, status: { not: "FAILED" } }, data: { status: "FAILED", error: update.error ?? "Delivery failed" } });
        await broadcastDelivery(await broadcastSends(), "FAILED", update.error ?? null);
        log.warn({ channel, providerMessageId: update.providerMessageId, error: update.error }, "Channel message delivery failed");
        return;
      }
      const rank = RANK[update.status] ?? 0;
      const lower = (Object.keys(RANK) as ChannelMessageStatus[]).filter((s) => (RANK[s] ?? 0) < rank);
      await prisma.channelMessage.updateMany({ where: { ...where, status: { in: lower } }, data: { status: update.status } });
      await broadcastDelivery(await broadcastSends(), update.status, null);
    },
  };
}

export type ChannelService = ReturnType<typeof channelService>;
