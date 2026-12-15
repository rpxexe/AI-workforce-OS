// Approved WhatsApp templates of an employee's number, for the broadcast wizard. Each provider adapter holds its own credentials.
import type { ProviderTemplate, WhatsAppProvider } from "@workforce/channels";
import type { TemplateCategory } from "@workforce/shared";
import type { ChannelRow } from "./channels/service.ts";

/** Null when the provider is not configured or cannot list them (the user then types name, language and category). */
export async function listTemplates(channel: ChannelRow, provider: WhatsAppProvider | null): Promise<ProviderTemplate[] | null> {
  if (!provider?.listTemplates) return null;
  const wabaId = (channel.config as { wabaId?: string }).wabaId;
  return provider.listTemplates(channel.address, { wabaId });
}

/** Whether we pay Meta for the channel's template sends: a platform number (no `connectionId`). */
export const billedChannel = (channel: ChannelRow) => !(channel.config as { connectionId?: string }).connectionId;

/**
 * The category the provider lists for a template (matched on name and language), never the client's word: billing
 * prices by it. Null when the provider cannot list templates or does not have this one.
 */
export async function listedCategory(channel: ChannelRow, provider: WhatsAppProvider | null, template: { name: string; language: string }): Promise<TemplateCategory | null> {
  const list = await listTemplates(channel, provider).catch(() => null);
  return list?.find((t) => t.name === template.name && t.language === template.language)?.category ?? null;
}
