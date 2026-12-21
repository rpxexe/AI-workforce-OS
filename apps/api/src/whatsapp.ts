// The send_whatsapp tool's service: the employee's WhatsApp channel sends it, and the channel service logs the ChannelMessage.
import { prisma } from "@workforce/database";
import { ToolError, type ToolServices } from "@workforce/tools";
import type { ChannelService } from "./channels/service.ts";

export const whatsappSender =
  (send: ChannelService["send"]): ToolServices["sendWhatsApp"] =>
  async (scope, { to, text, customerId, conversationId, template, media }) => {
    const channel = await prisma.employeeChannel.findFirst({
      where: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, employeeId: scope.employeeId, kind: "whatsapp", enabled: true },
    });
    if (!channel) throw new ToolError("This employee has no WhatsApp channel");
    const error = await send(channel, to, text, { customerId, conversationId, startedAt: Date.now(), template, media });
    if (error) throw new ToolError(error);
  };
