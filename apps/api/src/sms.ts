// The send_sms tool's service: one text through the number's own provider, always logged as a ChannelMessage.
import { prisma } from "@workforce/database";
import { TelephonyError, type TelephonyProvider } from "@workforce/telephony";
import { ToolError, type ToolServices } from "@workforce/tools";
import { normalizeCustomerId } from "@workforce/shared";
import { optedOut } from "./opt-outs.ts";

export const smsSender =
  (telephony: (name: string, connectionId: string | null) => Promise<TelephonyProvider>, log: { error: (obj: unknown, msg: string) => void } = console): ToolServices["sendSms"] =>
  async (scope, { phoneNumberId, to, text, dlt }) => {
    const number = await prisma.phoneNumber.findFirst({ where: { id: phoneNumberId, organizationId: scope.organizationId, workspaceId: scope.workspaceId } });
    if (!number) throw new ToolError("The configured phone number was not found");
    if (await optedOut(scope.organizationId, normalizeCustomerId(to), "sms")) throw new ToolError("This customer has opted out of SMS (they replied STOP)");
    let provider: TelephonyProvider;
    try {
      provider = await telephony(number.provider, number.connectionId);
    } catch {
      throw new ToolError("The phone provider is not available");
    }
    if (!provider.sendSms) throw new ToolError("This phone provider cannot send SMS");
    const record = { organizationId: scope.organizationId, workspaceId: scope.workspaceId, employeeId: number.employeeId, channel: "sms", direction: "OUTBOUND" as const, from: number.number, to, text };
    let messageId: string;
    try {
      ({ messageId } = await provider.sendSms({ from: number.number, to, text, dlt: dlt && { entityId: dlt.entityId, templateId: dlt.templateId } }));
    } catch (err) {
      const reason = err instanceof TelephonyError ? err.message : "unknown error";
      await prisma.channelMessage.create({ data: { ...record, status: "FAILED", error: reason } });
      throw new ToolError(`The SMS could not be sent: ${reason}`);
    }
    // The text is out: a failed log write must not read as a failed send (the model would send it twice).
    await prisma.channelMessage.create({ data: { ...record, status: "SENT", providerMessageId: messageId || null } }).catch((err) => log.error({ err, phoneNumberId }, "SMS sent but its log row could not be written"));
    return { messageId };
  };
