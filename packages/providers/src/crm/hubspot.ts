// HubSpot CRM v3 with a service key or private app token (Bearer). Finds the contact by email, else phone; creates it
// when new; identity fills its properties and everything else goes on a note associated with it.
import { ProviderError, type CrmRecord } from "@workforce/shared";
import type { CrmClient } from "../types.ts";
import { crmJson, noteText, splitName } from "./common.ts";

const API = "https://api.hubapi.com";
/** HubSpot's own association type: note to contact. */
const NOTE_TO_CONTACT = 202;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function hubspotCrm(options: { accessToken: string; fetch?: typeof fetch; api?: string }): CrmClient {
  const http = options.fetch ?? fetch;
  const api = options.api ?? API;
  const call = <T>(method: string, path: string, body?: object) =>
    crmJson<T>(http, `${api}${path}`, {
      label: "HubSpot",
      method,
      headers: { authorization: `Bearer ${options.accessToken}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });

  /** The first contact whose email, phone or mobile phone matches. */
  async function find(record: CrmRecord) {
    const groups = [
      record.email && [{ propertyName: "email", operator: "EQ", value: record.email }],
      record.phone && [{ propertyName: "phone", operator: "EQ", value: record.phone }],
      record.phone && [{ propertyName: "mobilephone", operator: "EQ", value: record.phone }],
    ].filter((g): g is { propertyName: string; operator: string; value: string }[] => Boolean(g));
    const found = await call<{ results?: { id: string }[] }>("POST", "/crm/v3/objects/contacts/search", {
      filterGroups: groups.map((filters) => ({ filters })),
      properties: ["email"],
      limit: 1,
    });
    return found?.results?.[0]?.id ?? null;
  }

  return {
    name: "hubspot",

    async upsertContact(record) {
      if (!record.email && !record.phone) throw new ProviderError("invalid", "A CRM contact needs an email or a phone number");
      const { first, last } = splitName(record.name);
      const properties = Object.fromEntries(
        Object.entries({ email: record.email, phone: record.phone, firstname: first, lastname: last, company: record.company }).filter(([, v]) => v),
      );
      const existing = await find(record);
      let id = existing;
      if (existing) await call("PATCH", `/crm/v3/objects/contacts/${encodeURIComponent(existing)}`, { properties });
      else id = (await call<{ id: string }>("POST", "/crm/v3/objects/contacts", { properties }))?.id ?? null;
      if (!id) throw new ProviderError("unavailable", "HubSpot created the contact but returned no id");
      const note = noteText(record);
      if (note)
        await call("POST", "/crm/v3/objects/notes", {
          properties: { hs_timestamp: new Date().toISOString(), hs_note_body: escapeHtml(note).replace(/\n/g, "<br>") },
          associations: [{ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: NOTE_TO_CONTACT }] }],
        });
      return { id, created: !existing };
    },

    async check() {
      // Proves the token and the contacts read scope.
      await call("GET", "/crm/v3/objects/contacts?limit=1");
    },
  };
}
