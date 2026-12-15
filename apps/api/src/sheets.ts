// Reading a Google Sheet link as rows: the sheet's CSV export, fetched through safeFetch (public sheets only).
import { parseCsv } from "@workforce/shared";
import { safeFetch } from "@workforce/tools";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";

export class SheetError extends Error {}

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const MAX_ROWS = 5001; // the call-list wizard's cap: a header plus 5000 leads
const CACHE_MS = 60_000;
const NOT_SHARED = 'Share the sheet as "Anyone with the link can view"';
const cache = new Map<string, { at: number; rows: string[][] }>();
const MAX_CACHED = 50;
const SLOW = "The sheet did not answer within 15 s";

/** The CSV export address of a Google Sheets link; null for anything else. */
export function sheetCsvUrl(shareUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(shareUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
  const id = /^\/spreadsheets\/d\/([\w-]+)/.exec(url.pathname)?.[1];
  if (!id) return null;
  // A published link (/d/e/<key>/pub?output=csv) is already CSV.
  if (/\/pub$/.test(url.pathname) && url.searchParams.get("output") === "csv") return url.toString();
  const gid = /gid=(\d+)/.exec(url.hash)?.[1] ?? url.searchParams.get("gid") ?? "0";
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${/^\d+$/.test(gid) ? gid : "0"}`;
}

async function bodyText(res: Response, signal: AbortSignal): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    if (signal.aborted) throw new SheetError(SLOW);
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new SheetError("The sheet is larger than 2 MB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The sheet at a Google Sheets link as rows of text (header included). Cached for a minute per link. */
export async function readSheet(shareUrl: string, http: typeof fetch = safeFetch): Promise<string[][]> {
  const csvUrl = sheetCsvUrl(shareUrl);
  if (!csvUrl) throw new SheetError("Paste a Google Sheets link (https://docs.google.com/spreadsheets/d/...)");
  const hit = cache.get(csvUrl);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;

  const signal = AbortSignal.timeout(TIMEOUT_MS); // one limit for every hop and the body
  let target = csvUrl;
  let res: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      res = await http(target, { redirect: "manual", signal });
    } catch {
      throw new SheetError(signal.aborted ? SLOW : "Google Sheets could not be reached; try again");
    }
    const next = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !next) break;
    await res.body?.cancel().catch(() => {});
    try {
      target = new URL(next, target).toString();
    } catch {
      throw new SheetError("Google answered with a broken redirect");
    }
    if (new URL(target).hostname === "accounts.google.com") throw new SheetError(NOT_SHARED); // private sheets 302 to sign-in
    if (hop === MAX_REDIRECTS) throw new SheetError("Google Sheets redirected too many times");
  }
  if (!res) throw new SheetError("Google Sheets could not be reached; try again");
  if (res.status === 404) throw new SheetError("Sheet not found: check the link");
  if (res.status === 401 || res.status === 403) throw new SheetError(NOT_SHARED);
  if (!res.ok) throw new SheetError(`Google Sheets answered with an error (${res.status})`);
  // A private sheet answers with a sign-in page instead of CSV.
  if (/text\/html/i.test(res.headers.get("content-type") ?? "")) throw new SheetError(NOT_SHARED);
  let text: string;
  try {
    text = await bodyText(res, signal);
  } catch (err) {
    throw err instanceof SheetError ? err : new SheetError(signal.aborted ? SLOW : "Google Sheets could not be reached; try again");
  }
  const rows = parseCsv(text);
  if (rows.length > MAX_ROWS) throw new SheetError(`A sheet takes at most ${MAX_ROWS - 1} rows; this one has ${rows.length - 1}`);
  const now = Date.now();
  for (const [key, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(key);
  while (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!); // oldest first: Map keeps insertion order
  cache.set(csvUrl, { at: now, rows });
  return rows;
}

const digits = (v: string) => v.replace(/\D/g, "");
const PHONE_LIKE = /^[\d\s+().-]+$/;
/** "ph: 98765 43210" and "98765 43210 (mobile)" count as the bare number; other text is left alone. */
const bare = (v: string) => v.trim().replace(/^(?:ph|tel|phone|mob|mobile)\s*:\s*/i, "").replace(/\s*\([a-z ]+\)$/i, "").trim();

/** The first row whose `column` matches `value` (header = row 0, first 20 columns). Phone-like values match on their last 10 digits; anything else on trimmed text. */
export function lookupRow(rows: string[][], column: string, value: string): Record<string, string> | null {
  const header = (rows[0] ?? []).slice(0, 20).map((h) => h.trim().toLowerCase());
  const col = header.indexOf(column.trim().toLowerCase());
  if (col < 0) return null;
  const want = value.trim().toLowerCase();
  const wantDigits = PHONE_LIKE.test(bare(value)) ? digits(bare(value)) : "";
  const hit = rows.slice(1).find((r) => {
    const cell = r[col] ?? "";
    const cellDigits = PHONE_LIKE.test(bare(cell)) ? digits(bare(cell)) : "";
    return wantDigits.length >= 7 && cellDigits.length >= 7 ? wantDigits.slice(-10) === cellDigits.slice(-10) : cell.trim().toLowerCase() === want;
  });
  return hit ? Object.fromEntries((rows[0] ?? []).slice(0, 20).map((h, i) => [h, hit[i] ?? ""])) : null;
}

export function sheetRoutes(app: FastifyInstance, authenticate: Authenticate, http: typeof fetch = safeFetch) {
  const { member, inWorkspace } = guards(authenticate);
  app.post("/workspaces/:workspaceId/sheets/read", async (req): Promise<{ rows: string[][] }> => {
    const { workspaceId } = z.object({ workspaceId: z.string().min(1) }).parse(req.params);
    await inWorkspace(member(req), workspaceId);
    const { url } = z.object({ url: z.string().min(1).max(2000) }).parse(req.body);
    try {
      return { rows: await readSheet(url, http) };
    } catch (err) {
      if (err instanceof SheetError) throw httpError(400, err.message);
      throw err;
    }
  });
}
