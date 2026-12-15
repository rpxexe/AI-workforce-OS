// Instantly API v2: a captured person becomes a lead in one campaign (Bearer key). A lead already in the campaign is skipped, not duplicated.
import { ProviderError } from "@workforce/shared";
import type { CrmClient } from "../types.ts";
import { crmJson, splitName } from "./common.ts";

const API = "https://api.instantly.ai/api/v2";

export function instantlyCrm(options: { apiKey: string; campaignId: string; fetch?: typeof fetch }): CrmClient {
  const http = options.fetch ?? fetch;
  const call = <T>(method: string, path: string, body?: object) =>
    crmJson<T>(http, `${API}${path}`, {
      label: "Instantly",
      method,
      headers: { authorization: `Bearer ${options.apiKey}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });

  return {
    name: "instantly",

    async upsertContact(record) {
      if (!record.email) throw new ProviderError("invalid", "Instantly needs the lead's email: add an email variable to the call analysis");
      const { first, last } = splitName(record.name);
      const lead = await call<{ id?: string }>("POST", "/leads", {
        campaign: options.campaignId,
        skip_if_in_campaign: true,
        email: record.email,
        first_name: first || undefined,
        last_name: last || undefined,
        phone: record.phone,
        company_name: record.company,
        custom_variables: record.details,
      });
      // A 2xx with no id: skip_if_in_campaign kept the existing lead (assumed; not tried live), so not a failure.
      if (!lead?.id) return { id: record.email, created: false };
      return { id: lead.id, created: true };
    },

    async check() {
      await call("GET", `/campaigns/${encodeURIComponent(options.campaignId)}`);
    },
  };
}
