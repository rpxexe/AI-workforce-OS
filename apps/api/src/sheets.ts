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
export const clearSheetCache = () => cache.clear();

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

async function bodyText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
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

  let target = csvUrl;
  let res: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      res = await http(target, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new SheetError("Google Sheets could not be reached; try again");
    }
    const next = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !next) break;
    await res.body?.cancel();
    target = new URL(next, target).toString();
    if (hop === MAX_REDIRECTS) throw new SheetError("Google Sheets redirected too many times");
  }
  if (!res) throw new SheetError("Google Sheets could not be reached; try again");
  if (res.status === 404) throw new SheetError("Sheet not found: check the link");
  if (res.status === 401 || res.status === 403) throw new SheetError(NOT_SHARED);
  if (!res.ok) throw new SheetError(`Google Sheets answered with an error (${res.status})`);
  // A private sheet answers with a sign-in page instead of CSV.
  if (/text\/html/i.test(res.headers.get("content-type") ?? "")) throw new SheetError(NOT_SHARED);
  const rows = parseCsv(await bodyText(res));
  if (rows.length > MAX_ROWS) throw new SheetError(`A sheet takes at most ${MAX_ROWS - 1} rows; this one has ${rows.length - 1}`);
  cache.set(csvUrl, { at: Date.now(), rows });
  return rows;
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
