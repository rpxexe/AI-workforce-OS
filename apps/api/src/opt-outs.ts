// Opt-outs (STOP / START) are per organization and channel, like Phase E's InvalidNumber.
import { prisma } from "@workforce/database";

export type OptOutChannel = "sms" | "whatsapp";

export async function optedOut(organizationId: string, phone: string, channel: OptOutChannel) {
  return (await prisma.optOut.count({ where: { organizationId, phone, channel } })) > 0;
}
