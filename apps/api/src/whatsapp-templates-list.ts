// Approved WhatsApp templates of an employee's number, for the broadcast wizard. Each provider adapter holds its own credentials.
import type { ProviderTemplate, WhatsAppProvider } from "@workforce/channels";
import type { ChannelRow } from "./channels/service.ts";

/** Null when the provider is not configured or cannot list them (the user then types name, language and category). */
export async function listTemplates(channel: ChannelRow, provider: WhatsAppProvider | null): Promise<ProviderTemplate[] | null> {
  if (!provider?.listTemplates) return null;
  const wabaId = (channel.config as { wabaId?: string }).wabaId;
  return provider.listTemplates(channel.address, { wabaId });
}
