import { randomBytes, timingSafeEqual } from "node:crypto";
import { ChannelError, resendEmail, toInboundEmail, type EmailProvider, type WhatsAppProvider } from "@workforce/channels";
import { Prisma, prisma } from "@workforce/database";
import { sealKey } from "@workforce/providers";
import {
  ADMIN_ROLE,
  channelConfigSchemas,
  inboundEmailSchema,
  listChannelMessagesQuery,
  MESSAGING_CHANNELS,
  normalizeCustomerId,
  setChannelSchema,
  WHATSAPP_PROVIDERS,
  type ChannelConfigs,
  type ChannelKind,
  type ChannelMedia,
  type ChannelMessageRecord,
  type EmployeeChannelInfo,
  type EmployeeChannels,
  type MessagingChannel,
  type ToolName,
  type WhatsAppProviderName,
  type ChannelMessagePage,
} from "@workforce/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ProviderService } from "../providers/service.ts";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "../auth.ts";
import { keysetQuery, pagingContext } from "../cursor.ts";
import { employeeParams, within } from "../employees.ts";
import { handleSandbox, isSandboxAddress } from "../whatsapp-sandbox.ts";
import { smsWebhookPath } from "./sms.ts";
import { whatsappProviderOf, type ChannelRow, type ChannelService } from "./service.ts";

const channelParams = employeeParams.extend({ kind: z.enum(MESSAGING_CHANNELS) });
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
const emailHookParams = z.object({ channelId: z.string().min(1), token: z.string().min(1) });
const providerParams = z.object({ provider: z.enum(WHATSAPP_PROVIDERS), connection: z.string().min(1).optional() });
const connectionParams = z.object({ connection: z.string().min(1) });
/** What each WhatsApp provider needs in .env. */
const MISSING: Record<WhatsAppProviderName, string> = {
  meta: "META_WHATSAPP_ACCESS_TOKEN, META_APP_SECRET, META_WHATSAPP_VERIFY_TOKEN",
  twilio: "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN",
  telnyx: "TELNYX_API_KEY, TELNYX_PUBLIC_KEY",
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The organization's messaging connection carrying a WhatsApp channel's number; null = the platform's account. */
const connectionOf = (c: ChannelRow) => (c.config as { connectionId?: string }).connectionId ?? null;

/** Where the outside world reaches this API: PUBLIC_URL, or the address the dashboard used. */
const baseUrl = (publicUrl: string | null, req: FastifyRequest) => (publicUrl ?? `${req.protocol}://${req.host}`).replace(/\/+$/, "");

const toInfo = (c: ChannelRow, admin: boolean, base: string): EmployeeChannelInfo => {
  const kind = c.kind as MessagingChannel;
  return {
    kind,
    enabled: c.enabled,
    allowedTools: c.allowedTools as ToolName[] | null,
    config: c.config as Record<string, unknown>,
    address: c.address,
    secret: admin && kind !== "whatsapp" && kind !== "sms" ? c.secret : null,
    url:
      kind === "web_chat"
        ? `${base}/widget.js`
        : kind === "whatsapp"
          ? `${base}/channels/whatsapp/${whatsappProviderOf(c)}${connectionOf(c) ? `/c/${connectionOf(c)}` : ""}/webhook`
          : admin && kind === "email"
            ? `${base}/hooks/email/${c.id}/${c.secret}`
            : null, // SMS: set from the number's provider by the route
    previewUrl: kind === "web_chat" ? `${base}/chat/${c.address}/demo` : null,
    updatedAt: c.updatedAt.toISOString(),
  };
};

export const toRecord = (m: Prisma.ChannelMessageGetPayload<object>): ChannelMessageRecord => ({
  id: m.id,
  channel: m.channel as ChannelKind,
  direction: m.direction,
  status: m.status,
  employeeId: m.employeeId,
  customerId: m.customerId,
  conversationId: m.conversationId,
  providerMessageId: m.providerMessageId,
  from: m.from,
  to: m.to,
  text: m.text,
  media: (m.media as ChannelMedia[] | null) ?? [],
  error: m.error,
  attempts: m.attempts,
  latencyMs: m.latencyMs,
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
});

export function channelRoutes(
  app: FastifyInstance,
  authenticate: Authenticate,
  deps: { service: ChannelService; /** The platform's accounts now, the default first. */ whatsapp: () => WhatsAppProvider[]; /** The platform's Resend accounts that can receive. */ receivers: () => EmailProvider[]; /** Who sends the platform's email; null: test mode. */ emailProvider: () => string | null; publicUrl: string | null; providers: ProviderService; secret?: string | null },
) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const { service, whatsapp } = deps;

  // ---- Provider webhooks (public, verified) ----

  void app.register(async (hooks) => {
    // Kept raw: providers sign the exact body (Twilio signs the form fields, parsed from it).
    hooks.addContentTypeParser(["application/json", "application/x-www-form-urlencoded"], { parseAs: "string" }, (_req, body, done) => done(null, body));

    /** The provider named in the URL: an organization's connection (/c/<id>), else the platform's account (503 naming what to add to .env). */
    const providerFor = async (req: FastifyRequest) => {
      const { provider: name, connection = null } = providerParams.parse(req.params);
      if (connection) {
        const provider = await deps.providers.whatsapp(name, connection, `${baseUrl(deps.publicUrl, req)}/channels/whatsapp/${name}/c/${connection}/webhook`);
        if (!provider) throw httpError(404, "Unknown WhatsApp connection");
        return { provider, connection };
      }
      const provider = whatsapp().find((p) => p.name === name);
      if (!provider) throw httpError(503, `WhatsApp through ${name} is not configured. Missing in .env: ${MISSING[name]}`);
      return { provider, connection };
    };

    // Meta's subscription handshake. Twilio and Telnyx have none.
    const handshake = async (req: FastifyRequest, reply: FastifyReply) => {
      const { provider } = await providerFor(req);
      if (!provider.verifySubscription) throw httpError(404, "Not found");
      const challenge = provider.verifySubscription(req.query as Record<string, unknown>);
      if (challenge === null) throw httpError(403, "Verify token does not match");
      return reply.type("text/plain").send(challenge);
    };
    hooks.get("/channels/whatsapp/:provider/webhook", handshake);
    hooks.get("/channels/whatsapp/:provider/c/:connection/webhook", handshake);

    const receive = async (req: FastifyRequest, reply: FastifyReply) => {
      const { provider, connection } = await providerFor(req);
      const parsed = provider.parseWebhook({
        // Signed over the exact public URL the provider called (Twilio).
        url: baseUrl(deps.publicUrl, req) + req.url,
        rawBody: typeof req.body === "string" ? req.body : "",
        headers: req.headers,
      });
      if (!parsed) throw httpError(403, "Invalid webhook signature");
      // Answered after the reply: providers retry webhooks that are slow to answer. Retries are deduplicated.
      void (async () => {
        for (const update of parsed.statuses) await service.delivery("whatsapp", update);
        await Promise.all(
          parsed.messages.map(async (inbound) => {
            // The platform's own Twilio sandbox number serves the dashboard's QR test, not an employee's channel.
            if (provider.name === "twilio" && !connection && isSandboxAddress(inbound.address)) return handleSandbox({ service, provider, log: req.log }, inbound);
            const channel = await prisma.employeeChannel.findUnique({ where: { kind_address: { kind: "whatsapp", address: inbound.address } } });
            if (!channel) return req.log.warn({ provider: provider.name, address: inbound.address }, "No employee answers this WhatsApp number");
            // The number must be on the account that sent the webhook: another organization's connection cannot reach it.
            if (whatsappProviderOf(channel) !== provider.name || connectionOf(channel) !== connection)
              return req.log.warn({ provider: provider.name, address: inbound.address }, "This WhatsApp number is set up for another provider or account");
            await service.receive(channel, inbound);
          }),
        );
      })().catch((err: unknown) => req.log.error({ err }, "Handling a WhatsApp webhook failed"));
      return reply.code(200).type(provider.ack.contentType).send(provider.ack.body);
    };
    hooks.post("/channels/whatsapp/:provider/webhook", receive);
    hooks.post("/channels/whatsapp/:provider/c/:connection/webhook", receive);
  });

  // Resend: received mail (fetched in full) and delivery events, Svix-signed.
  void app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));
    const resendWebhook = async (req: FastifyRequest, reply: FastifyReply) => {
      // An organization's Resend connection (/c/<id>, its own signing secret), or the platform's account.
      const { connection } = (req.params as { connection?: string }).connection ? connectionParams.parse(req.params) : { connection: null };
      let receivers = deps.receivers();
      if (connection) {
        const row = await prisma.providerConnection.findFirst({ where: { id: connection, providerType: "email", providerId: "resend", status: "active" } });
        if (!row) throw httpError(404, "Unknown email connection");
        const { credentials, fetch: http } = deps.providers.conn(row);
        receivers = [resendEmail({ apiKey: credentials.apiKey ?? "", webhookSecret: credentials.webhookSecret || undefined, fetch: http })];
      }
      if (receivers.length === 0) throw httpError(503, "Resend is not configured. Missing in .env: RESEND_API_KEY, RESEND_WEBHOOK_SECRET");
      let parsed: Awaited<ReturnType<EmailProvider["readWebhook"]>> = null;
      try {
        // The account whose secret signed it: the saved one, or .env's while mail still arrives there.
        for (const resend of receivers) parsed ??= await resend.readWebhook({ url: baseUrl(deps.publicUrl, req) + req.url, rawBody: typeof req.body === "string" ? req.body : "", headers: req.headers });
      } catch (err) {
        // The received email could not be fetched: an error makes Resend send the webhook again.
        if (err instanceof ChannelError) throw httpError(502, err.message);
        throw err;
      }
      if (!parsed) throw httpError(403, "Invalid webhook signature");
      for (const update of parsed.statuses) await service.delivery("email", update);
      // Recording is quick; answering is a background job.
      for (const inbound of parsed.messages) {
        const channel = await prisma.employeeChannel.findUnique({ where: { kind_address: { kind: "email", address: inbound.address } } });
        // An organization's connection only delivers mail for its own employees.
        if (channel && (!connection || channel.organizationId === (await prisma.providerConnection.findUnique({ where: { id: connection }, select: { organizationId: true } }))?.organizationId))
          await service.receive(channel, inbound);
      }
      return reply.code(200).send();
    };
    hooks.post("/channels/email/resend/webhook", resendWebhook);
    hooks.post("/channels/email/resend/c/:connection/webhook", resendWebhook);
  });

  // An inbound-email service (or a forwarding script) posts each email here, in our JSON shape.
  app.post("/hooks/email/:channelId/:token", async (req, reply) => {
    const { channelId, token } = emailHookParams.parse(req.params);
    const channel = await prisma.employeeChannel.findFirst({ where: { id: channelId, kind: "email" } });
    if (!channel || !same(token, channel.secret)) throw httpError(404, "Not found");
    const inbound = toInboundEmail(inboundEmailSchema.parse(req.body), channel.address);
    if (!inbound) throw httpError(400, "The sender's address could not be read");
    service.receive(channel, inbound).catch((err: unknown) => req.log.error({ err }, "Handling an inbound email failed"));
    return reply.code(202).send({ accepted: true });
  });

  // ---- Dashboard ----

  const base = "/workspaces/:workspaceId/employees/:id/channels";
  const employeeIn = async (scope: { organizationId: string; workspaceId: string }, id: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id, ...within(scope) }, select: { id: true } });
    if (!employee) throw httpError(404, "Employee not found");
  };

  const smsNumberOf = async (scope: { organizationId: string; workspaceId: string }, phoneNumberId: string) => {
    const number = await prisma.phoneNumber.findFirst({ where: { id: phoneNumberId, ...within(scope) } });
    if (!number) throw httpError(400, "Choose one of this workspace's phone numbers");
    const telephony = await deps.providers.telephony(number.provider, number.connectionId);
    if (!telephony.sendSms) throw httpError(400, "This phone provider cannot send SMS");
    return number;
  };

  /** The address to give the number's provider for incoming texts, set there when the provider's API allows (`configure`). */
  const smsWebhook = async (number: { number: string; provider: string; connectionId: string | null; providerNumberId: string }, base: string, configure = false) => {
    let telephony: Awaited<ReturnType<ProviderService["telephony"]>>;
    try {
      telephony = await deps.providers.telephony(number.provider, number.connectionId);
    } catch (err) {
      return { url: null, warning: err instanceof Error ? err.message : "The phone provider is not available" };
    }
    const plain = `${base}${smsWebhookPath(number)}`;
    const url = telephony.webhookUrl?.(plain) ?? plain;
    if (!configure || !telephony.configureSmsWebhook) return { url, warning: undefined };
    try {
      await telephony.configureSmsWebhook({ number: number.number, providerNumberId: number.providerNumberId, url });
      return { url, warning: undefined };
    } catch (err) {
      return { url, warning: `Saved, but ${number.number} could not be pointed at us automatically (${err instanceof Error ? err.message : "unknown error"}). Paste this address into the provider's incoming SMS setting: ${url}` };
    }
  };

  /**
   * Turns WhatsApp calling on or off at Meta for a saved-to-be Meta channel. Returns the sealed SIP password to store
   * (null: clear it), or undefined when nothing changed. Meta's own settings are the only part the provider API can do:
   * the SIP domain/trunk on Twilio or Telnyx is set up by hand (see the dashboard notice).
   */
  const applyCalling = async (
    scope: { organizationId: string; workspaceId: string },
    config: Extract<ChannelConfigs["whatsapp"], { provider: "meta" }>,
    was: boolean,
    ownId?: string,
  ): Promise<{ sealed: string | null; password: string | null } | undefined> => {
    const wanted = config.calling;
    if (!wanted?.enabled && !was) return undefined;
    // Meta's settings change only for a number this channel may own: the save's unique (kind, address) check, done first.
    // shortcut: two saves racing for one free number can both reach Meta; save-then-call with rollback if that ever matters.
    if (await prisma.employeeChannel.findFirst({ where: { kind: "whatsapp", address: config.phoneNumberId, id: { not: ownId ?? "" } }, select: { id: true } }))
      throw httpError(409, "Another employee already answers this WhatsApp number");
    const meta = await deps.providers.whatsapp("meta", config.connectionId ?? null);
    if (!meta?.enableCalling) throw httpError(503, "WhatsApp through Meta is not configured. Missing in .env: " + MISSING.meta);
    let sipUri = "";
    if (wanted?.enabled) {
      // Meta's INVITE names the WhatsApp business number, so that is how the call finds this channel (see voice admit).
      if (!config.displayNumber) throw httpError(400, "Enter the WhatsApp phone number: incoming calls are matched to the employee by it");
      // The number is typed by the admin: it must be the one Meta has for this phone number id, or anyone could claim another's.
      let theirs: string | null;
      try {
        theirs = (await meta.displayNumber?.(config.phoneNumberId)) ?? null;
      } catch (err) {
        if (err instanceof ChannelError) throw httpError(502, err.message);
        throw err;
      }
      if (!theirs || normalizeCustomerId(theirs) !== normalizeCustomerId(config.displayNumber))
        throw httpError(400, "This number does not match the WhatsApp number Meta has for this channel");
      const taken = (await prisma.employeeChannel.findMany({ where: { kind: "whatsapp", id: { not: ownId ?? "" }, config: { path: ["displayNumber"], equals: config.displayNumber } } })).some((c) => (c.config as { calling?: { enabled?: boolean } }).calling?.enabled);
      if (taken) throw httpError(400, "This WhatsApp number cannot be used for calling. Contact support.");
      if (!deps.secret) throw httpError(503, "AI_CREDENTIALS_KEY is not set, so the SIP password cannot be stored");
      const number = await prisma.phoneNumber.findFirst({ where: { id: wanted.phoneNumberId, provider: wanted.sipProvider, ...within(scope) } });
      if (!number) throw httpError(400, "Choose one of this workspace's phone numbers to answer calls");
      const host = wanted.sipProvider === "twilio" ? process.env.TWILIO_SIP_DOMAIN : process.env.TELNYX_SIP_HOST;
      if (!host) throw httpError(503, `Missing in .env: ${wanted.sipProvider === "twilio" ? "TWILIO_SIP_DOMAIN" : "TELNYX_SIP_HOST"}`);
      sipUri = `sip:${number.number}@${host}`;
    }
    try {
      const { sipPassword } = await meta.enableCalling({ phoneNumberId: config.phoneNumberId, sipUri, enabled: !!wanted?.enabled });
      return { sealed: sipPassword && deps.secret ? sealKey(sipPassword, deps.secret) : null, password: sipPassword };
    } catch (err) {
      if (err instanceof ChannelError) throw httpError(502, err.message);
      throw err;
    }
  };

  app.get(base, async (req): Promise<EmployeeChannels> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    await employeeIn(scope, id);
    const rows = await prisma.employeeChannel.findMany({ where: { employeeId: id, ...within(scope) }, orderBy: { createdAt: "asc" } });
    const url = baseUrl(deps.publicUrl, req);
    return {
      channels: await Promise.all(
        rows.map(async (c) => {
          const info = toInfo(c, scope.role === ADMIN_ROLE, url);
          if (c.kind !== "sms" || scope.role !== ADMIN_ROLE) return info; // admins only: the URL may carry a token
          const number = await prisma.phoneNumber.findFirst({ where: { id: (c.config as { phoneNumberId: string }).phoneNumberId, ...within(scope) } });
          return { ...info, url: number ? (await smsWebhook(number, url)).url : null };
        }),
      ),
      whatsappProviders: whatsapp().map((p) => p.name),
      emailProvider: deps.emailProvider(),
      emailWebhookUrl: deps.receivers().length > 0 ? `${url}/channels/email/resend/webhook` : null,
    };
  });

  // Creates or replaces the employee's settings for one channel.
  app.put(`${base}/:kind`, async (req): Promise<EmployeeChannelInfo> => {
    const { workspaceId, id, kind } = channelParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    await employeeIn(scope, id);
    const body = setChannelSchema.parse(req.body);
    const config = channelConfigSchemas[kind].parse(body.config);
    const existing = await prisma.employeeChannel.findUnique({ where: { employeeId_kind: { employeeId: id, kind } } });
    if (kind === "whatsapp" && (body.config as { calling?: unknown }).calling && (config as { provider: string }).provider !== "meta")
      throw httpError(400, "Calls from WhatsApp need the Meta (Cloud API) provider");
    const applied =
      kind === "whatsapp" && (config as { provider: string }).provider === "meta"
        ? await applyCalling(scope, config as Extract<ChannelConfigs["whatsapp"], { provider: "meta" }>, !!(existing?.config as { calling?: { enabled?: boolean } } | null)?.calling?.enabled, existing?.id)
        : undefined;
    // SMS: the workspace's own number, on a provider that sends SMS. The channel's address is the number.
    const sms = kind === "sms" ? await smsNumberOf(scope, (config as { phoneNumberId: string }).phoneNumberId) : null;
    const address =
      sms ? sms.number : "phoneNumberId" in config ? config.phoneNumberId : "number" in config ? config.number : "address" in config ? config.address : (existing?.address ?? `wc_${randomBytes(12).toString("base64url")}`);
    const data = {
      address,
      enabled: body.enabled,
      config: config as Prisma.InputJsonValue,
      allowedTools: body.allowedTools ?? Prisma.DbNull,
      ...(applied && { secretsSealed: applied.sealed }),
    };
    try {
      const saved = existing
        ? await prisma.employeeChannel.update({ where: { id: existing.id }, data })
        : await prisma.employeeChannel.create({
            data: { ...data, ...within(scope), employeeId: id, kind, secret: randomBytes(32).toString("hex"), createdBy: scope.userId },
          });
      const info = toInfo(saved, true, baseUrl(deps.publicUrl, req));
      if (applied?.password) {
        // shortcut: the username is the WhatsApp number's digits (Meta's "normalized business number"); not verified against Twilio/Telnyx docs.
        return { ...info, sipCredentials: { username: (config as { displayNumber?: string }).displayNumber?.replace(/\D/g, "") ?? "", password: applied.password } };
      }
      if (!sms) return info;
      // Pointing the number at us is best effort: a failure is a warning, the channel is saved.
      const { url, warning } = await smsWebhook(sms, baseUrl(deps.publicUrl, req), true);
      return { ...info, url, ...(warning && { warning }) };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
        throw httpError(409, kind === "whatsapp" ? "Another employee already answers this WhatsApp number" : "Another employee already uses this address");
      throw err;
    }
  });

  // Stops answering on the channel. Its message log stays.
  app.delete(`${base}/:kind`, async (req, reply) => {
    const { workspaceId, id, kind } = channelParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const { count } = await prisma.employeeChannel.deleteMany({ where: { employeeId: id, kind, ...within(scope) } });
    if (count === 0) throw httpError(404, "Channel not found");
    return reply.code(204).send();
  });

  // The log one page at a time, newest first; ?problems=true keeps messages not answered or not delivered.
  app.get("/workspaces/:workspaceId/channel-messages", async (req): Promise<ChannelMessagePage> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const { problems, limit, cursor, before, last, ...filters } = listChannelMessagesQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    const context = pagingContext(scope.workspaceId, filters.employeeId, filters.customerId, filters.conversationId, filters.channel, problems);
    const k = keysetQuery({ limit, cursor, before, last }, context, "date", "createdAt");
    const rows = await prisma.channelMessage.findMany({
      where: { AND: [{ ...within(scope), ...filters, ...(problems && { status: { in: ["FAILED", "REJECTED"] } }) }, k.where] },
      orderBy: [{ createdAt: k.order }, { id: k.order }],
      take: k.take,
    });
    const { page, nextCursor, prevCursor } = k.page(rows, (r) => r.createdAt);
    return { data: page.map(toRecord), nextCursor, prevCursor };
  });
}
