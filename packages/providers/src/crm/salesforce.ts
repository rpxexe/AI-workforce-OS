// Salesforce REST through the OAuth 2.0 client credentials flow (a connected app with a run-as user). A Contact, else a
// Lead, is found by email or phone and updated; a new person becomes a Lead. Everything else goes on a completed Task.
import { ProviderError, type CrmRecord } from "@workforce/shared";
import type { CrmClient } from "../types.ts";
import { crmJson, noteText, splitName } from "./common.ts";

const VERSION = "v62.0";

/** The org's My Domain host; only *.my.salesforce.com, so the vendor network is safe to use for it. */
export function salesforceHost(domain: string) {
  const host = domain.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.my\.salesforce\.com$/.test(host))
    throw new ProviderError("config", "My Domain must look like acme.my.salesforce.com (login.salesforce.com does not work)");
  return host;
}

/** A SOQL string literal. */
const soql = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export function salesforceCrm(options: { domain: string; clientId: string; clientSecret: string; fetch?: typeof fetch }): CrmClient {
  const http = options.fetch ?? fetch;
  const host = salesforceHost(options.domain);
  let session: { token: string; instance: string } | null = null;

  async function login() {
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: options.clientId, client_secret: options.clientSecret });
    const got = await crmJson<{ access_token?: string; instance_url?: string; error_description?: string }>(http, `https://${host}/services/oauth2/token`, {
      label: "Salesforce",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }).catch((err: unknown) => {
      // The token endpoint answers 400 for wrong keys; that is an auth failure, not a bad request.
      if (err instanceof ProviderError && err.kind === "invalid") throw new ProviderError("auth", err.message);
      throw err;
    });
    if (!got?.access_token) throw new ProviderError("auth", "Salesforce returned no access token");
    const instance = got.instance_url && /^https:\/\/[a-z0-9.-]+\.salesforce\.com$/i.test(got.instance_url) ? got.instance_url : `https://${host}`;
    session = { token: got.access_token, instance };
    return session;
  }

  /** A REST call; a 401 (expired session) logs in again once. */
  async function call<T>(method: string, path: string, body?: object, retried = false): Promise<T | null> {
    const s = session ?? (await login());
    try {
      return await crmJson<T>(http, `${s.instance}/services/data/${VERSION}${path}`, {
        label: "Salesforce",
        method,
        headers: { authorization: `Bearer ${s.token}`, ...(body && { "content-type": "application/json" }) },
        body: body && JSON.stringify(body),
      });
    } catch (err) {
      if (!retried && err instanceof ProviderError && err.kind === "auth") {
        session = null;
        return call<T>(method, path, body, true);
      }
      throw err;
    }
  }

  const query = (q: string) => call<{ records?: { Id: string }[] }>("GET", `/query?q=${encodeURIComponent(q)}`);

  async function find(record: CrmRecord) {
    const where = [record.email && `Email = ${soql(record.email)}`, record.phone && `Phone = ${soql(record.phone)}`, record.phone && `MobilePhone = ${soql(record.phone)}`]
      .filter(Boolean)
      .join(" OR ");
    for (const object of ["Contact", "Lead"] as const) {
      const extra = object === "Lead" ? " AND IsConverted = false" : "";
      const found = await query(`SELECT Id FROM ${object} WHERE (${where})${extra} ORDER BY LastModifiedDate DESC LIMIT 1`);
      const id = found?.records?.[0]?.Id;
      if (id) return { object, id };
    }
    return null;
  }

  return {
    name: "salesforce",

    async upsertContact(record) {
      if (!record.email && !record.phone) throw new ProviderError("invalid", "A CRM contact needs an email or a phone number");
      const { first, last } = splitName(record.name);
      const fields = Object.fromEntries(Object.entries({ Email: record.email, Phone: record.phone, FirstName: first, LastName: last }).filter(([, v]) => v));
      const existing = await find(record);
      let id: string;
      if (existing) {
        // Company exists on Leads only (Contacts belong to an Account).
        await call("PATCH", `/sobjects/${existing.object}/${encodeURIComponent(existing.id)}`, existing.object === "Lead" && record.company ? { ...fields, Company: record.company } : fields);
        id = existing.id;
      } else {
        // LastName and Company are required on a Lead.
        const created = await call<{ id?: string }>("POST", "/sobjects/Lead", { ...fields, LastName: last || "Unknown", Company: record.company || "Unknown" });
        if (!created?.id) throw new ProviderError("unavailable", "Salesforce created the lead but returned no id");
        id = created.id;
      }
      const note = noteText(record);
      if (note)
        await call("POST", "/sobjects/Task", {
          WhoId: id,
          Subject: `AI employee: ${record.source}`.slice(0, 255),
          Description: note.slice(0, 32_000),
          Status: "Completed",
          ActivityDate: new Date().toISOString().slice(0, 10),
        });
      return { id, created: !existing };
    },

    async check() {
      await login();
      await query("SELECT Id FROM Lead LIMIT 1");
    },
  };
}
