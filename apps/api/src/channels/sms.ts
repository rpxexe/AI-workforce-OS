// SMS as a channel: the sender that answers through the number's own telephony provider, and the inbound webhooks.
import { ChannelError, type ChannelSender, type InboundMessage } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { normalizeCustomerId, SMS_PROVIDERS } from "@workforce/shared";
import { TelephonyError, type TelephonyProvider } from "@workforce/telephony";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError } from "../auth.ts";
import type { ProviderService } from "../providers/service.ts";
import type { ChannelRow, ChannelService } from "./service.ts";

const hookParams = z.object({ provider: z.enum(SMS_PROVIDERS), connection: z.string().min(1).optional() });

type SmsConfig = { phoneNumberId: string; dlt?: { entityId: string; templateId: string } };

/** The webhook path for a number: the platform's account, or the organization's connection carrying it. */
export const smsWebhookPath = (n: { provider: string; connectionId: string | null }) => `/sms/${n.provider}${n.connectionId ? `/c/${n.connectionId}` : ""}`;

/** Sends an SMS channel's replies from its number through the number's provider; failures are `ChannelError`s, raised when sending. */
export const smsChannelSender = (channel: ChannelRow, telephony: (name: string, connectionId: string | null) => Promise<TelephonyProvider>): ChannelSender => ({
  kind: "sms",
  async send({ to, text }) {
    const { phoneNumberId, dlt } = channel.config as SmsConfig;
    const number = await prisma.phoneNumber.findFirst({ where: { id: phoneNumberId, organizationId: channel.organizationId, workspaceId: channel.workspaceId } });
    if (!number) throw new ChannelError("The SMS channel's phone number was removed");
    let provider: TelephonyProvider;
    try {
      provider = await telephony(number.provider, number.connectionId);
    } catch {
      throw new ChannelError("The phone provider is not available");
    }
    if (!provider.sendSms) throw new ChannelError("This phone provider cannot send SMS");
    try {
      const { messageId } = await provider.sendSms({ from: number.number, to, text, dlt });
      return { providerMessageId: messageId, attempts: 1 };
    } catch (err) {
      throw new ChannelError(err instanceof TelephonyError ? err.message : "The SMS could not be sent");
    }
  },
});

/** Form fields; a JSON body (Telnyx) is read from the raw text by the adapter. */
const formParams = (rawBody: string): Record<string, string> => (rawBody.trimStart().startsWith("{") ? {} : Object.fromEntries(new URLSearchParams(rawBody)));

export function smsRoutes(app: FastifyInstance, deps: { service: ChannelService; providers: ProviderService; publicUrl: string | null }) {
  void app.register(async (hooks) => {
    // Kept raw: some providers sign the exact body.
    hooks.addContentTypeParser(["application/json", "application/x-www-form-urlencoded"], { parseAs: "string" }, (_req, body, done) => done(null, body));

    const receive = async (req: FastifyRequest, reply: FastifyReply) => {
      const { provider: name, connection = null } = hookParams.parse(req.params);
      const telephony = await deps.providers.telephony(name, connection);
      const rawBody = typeof req.body === "string" ? req.body : "";
      const webhook = {
        // Signed over the exact public URL the provider called.
        url: (deps.publicUrl ?? `${req.protocol}://${req.host}`).replace(/\/+$/, "") + req.url,
        params: formParams(rawBody),
        rawBody,
        headers: req.headers,
      };
      if (!telephony.parseSms || !telephony.verifyWebhook(webhook)) throw httpError(403, "Invalid webhook signature");
      const sms = telephony.parseSms(webhook);
      // Answered after recording: providers retry webhooks that are slow to answer. Retries are deduplicated.
      if (sms)
        void (async () => {
          const address = normalizeCustomerId(sms.to);
          const channel = await prisma.employeeChannel.findUnique({ where: { kind_address: { kind: "sms", address } } });
          if (!channel) return req.log.warn({ provider: name, address }, "No employee answers SMS on this number");
          // The number must be on the account that sent the webhook: another organization's connection cannot reach it.
          const number = await prisma.phoneNumber.findFirst({ where: { id: (channel.config as SmsConfig).phoneNumberId, organizationId: channel.organizationId } });
          if (!number || number.provider !== name || number.connectionId !== connection)
            return req.log.warn({ provider: name, address }, "This number is set up for another provider or account");
          const inbound: InboundMessage = {
            channel: "sms",
            address,
            providerMessageId: sms.messageId,
            from: normalizeCustomerId(sms.from),
            text: sms.text,
            media: [],
            receivedAt: new Date(),
          };
          await deps.service.receive(channel, inbound);
        })().catch((err: unknown) => req.log.error({ err }, "Handling an SMS webhook failed"));
      // Twilio-style providers answer with markup; the rest only want a 2xx.
      return name === "twilio" || name === "signalwire" ? reply.code(200).type("text/xml").send("<Response/>") : reply.code(200).send();
    };
    hooks.post("/sms/:provider", receive);
    hooks.post("/sms/:provider/c/:connection", receive);
  });
}
