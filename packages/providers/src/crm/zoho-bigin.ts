// Zoho Bigin v2 through a Self Client refresh token. A Contact is found by email, else phone, and created when new;
// everything besides identity goes on a note. The access token is cached until a minute before it expires.
import { createHash } from "node:crypto";
import { ProviderError, type CrmRecord } from "@workforce/shared";
import type { CrmClient } from "../types.ts";
import { crmJson, noteText, splitName } from "./common.ts";

const DATA_CENTERS = ["com", "eu", "in", "com.au", "jp", "ca", "sa"] as const;
export type ZohoDataCenter = (typeof DATA_CENTERS)[number];

// Module level: the API builds a client per push, and Zoho allows 10 access tokens per refresh token per 10 minutes.
// Holds the in-flight promise too, so concurrent calls make one request. Swept on insert: expired entries go, and at most MAX_TOKENS stay (oldest dropped).
const MAX_TOKENS = 200;
const tokens = new Map<string, { token: Promise<string>; until: number }>();

export function zohoBiginCrm(options: { clientId: string; clientSecret: string; refreshToken: string; dataCenter: ZohoDataCenter; fetch?: typeof fetch }): CrmClient {
  const http = options.fetch ?? fetch;
  const dc = options.dataCenter;
  // Exact allowlist: the refresh token must never be sent to another host.
  if (!DATA_CENTERS.includes(dc)) throw new ProviderError("invalid", "Unknown Zoho data centre");
  const api = `https://www.zohoapis.${dc}/bigin/v2`;

  async function fetchToken() {
    const body = new URLSearchParams({ grant_type: "refresh_token", client_id: options.clientId, client_secret: options.clientSecret, refresh_token: options.refreshToken });
    const got = await crmJson<{ access_token?: string; expires_in?: number; error?: string }>(http, `https://accounts.zoho.${dc}/oauth/v2/token`, {
      label: "Zoho",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    // Zoho answers 200 with an error field for a bad refresh token.
    if (!got?.access_token) throw new ProviderError("auth", `Zoho returned no access token${got?.error ? `: ${got.error}` : ""}`);
    return { token: got.access_token, ttl: ((got.expires_in ?? 3600) - 60) * 1000 };
  }

  const cacheKey = createHash("sha256").update(`${dc}|${options.clientId}|${options.refreshToken}`).digest("hex");
  function token() {
    const hit = tokens.get(cacheKey);
    if (hit && Date.now() < hit.until) return hit.token;
    // Until is set once the token arrives; while in flight it is Infinity so callers share the promise.
    const entry = { token: Promise.resolve(""), until: Infinity };
    entry.token = fetchToken().then(
      (got) => {
        entry.until = Date.now() + got.ttl;
        return got.token;
      },
      (err) => {
        if (tokens.get(cacheKey) === entry) tokens.delete(cacheKey);
        throw err;
      },
    );
    const now = Date.now();
    for (const [k, v] of tokens) if (v.until <= now) tokens.delete(k);
    while (tokens.size >= MAX_TOKENS) tokens.delete(tokens.keys().next().value!); // oldest first: Map keeps insertion order
    tokens.set(cacheKey, entry);
    return entry.token;
  }

  const call = async <T>(method: string, path: string, body?: object) =>
    crmJson<T>(http, `${api}${path}`, {
      label: "Zoho",
      method,
      headers: { authorization: `Zoho-oauthtoken ${await token()}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });

  /** Search answers 204 (no body) when nothing matches. */
  async function find(record: CrmRecord) {
    const by: [string, string][] = [];
    if (record.email) by.push(["email", record.email]);
    if (record.phone) by.push(["phone", record.phone]);
    for (const [field, value] of by) {
      const found = await call<{ data?: { id: string }[] }>("GET", `/Contacts/search?${field}=${encodeURIComponent(value)}`);
      if (found?.data?.[0]?.id) return found.data[0].id;
    }
    return null;
  }

  return {
    name: "zoho_bigin",

    async upsertContact(record) {
      if (!record.email && !record.phone) throw new ProviderError("invalid", "A CRM contact needs an email or a phone number");
      let id = await find(record);
      const created = !id;
      if (!id) {
        const { first, last } = splitName(record.name);
        const row = Object.fromEntries(Object.entries({ First_Name: first, Last_Name: last || "Unknown", Email: record.email, Mobile: record.phone }).filter(([, v]) => v));
        const made = await call<{ data?: { details?: { id?: string } }[] }>("POST", "/Contacts", { data: [row] });
        id = made?.data?.[0]?.details?.id ?? null;
        if (!id) throw new ProviderError("unavailable", "Zoho created the contact but returned no id");
      }
      const note = noteText(record);
      if (note) await call("POST", `/Contacts/${encodeURIComponent(id)}/Notes`, { data: [{ Note_Title: `AI employee: ${record.source}`.slice(0, 120), Note_Content: note }] });
      return { id, created };
    },

    async check() {
      await call("GET", "/users?type=CurrentUser");
    },
  };
}
