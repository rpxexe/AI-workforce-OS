// What both CRM adapters share: splitting a name, the note text, and JSON calls that throw ProviderError.
import { kindOfStatus, ProviderError, type CrmRecord } from "@workforce/shared";

/** "Asha Rao Kumar" -> first "Asha", last "Rao Kumar"; a single word is the last name (CRMs require one). */
export function splitName(name: string | undefined) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { first: "", last: "" };
  if (words.length === 1) return { first: "", last: words[0]! };
  return { first: words[0]!, last: words.slice(1).join(" ") };
}

/** The note text: what came in besides identity, one "key: value" per line. Empty when there is nothing to add. */
export function noteText(record: CrmRecord) {
  const lines = Object.entries(record.details).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`);
  return lines.length > 0 ? [`From the AI employee (${record.source}):`, ...lines].join("\n") : "";
}

/** A JSON request to a CRM; non-2xx throws ProviderError with the CRM's message. Empty bodies (204) return null. */
export async function crmJson<T>(http: typeof fetch, url: string, init: RequestInit & { label: string }): Promise<T | null> {
  let res: Response;
  try {
    res = await http(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new ProviderError("unavailable", `${init.label} could not be reached`, err);
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    let detail = text.slice(0, 300);
    try {
      const body = JSON.parse(text) as { message?: string } | { message?: string; errorCode?: string }[];
      const first = Array.isArray(body) ? body[0] : body;
      if (first?.message) detail = "errorCode" in first && first.errorCode ? `${first.errorCode}: ${first.message}` : first.message;
    } catch {
      // Not JSON: the text itself.
    }
    throw new ProviderError(kindOfStatus(res.status), `${init.label} answered ${res.status}: ${detail}`);
  }
  return text ? (JSON.parse(text) as T) : null;
}
