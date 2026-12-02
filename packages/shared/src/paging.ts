// Cursor paging shared by list endpoints and the dashboard (apps/api/src/cursor.ts does the querying).
import { z } from "zod";

/**
 * ?limit= rows (default 20, at most 100), and at most one of ?cursor= (a page's nextCursor: the page after it),
 * ?before= (a page's prevCursor: the page before it) or ?last=1 (the last page).
 */
export const pagingQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(1000).optional(),
  before: z.string().min(1).max(1000).optional(),
  last: z.literal("1").optional(),
};

/** One page of a list in its order; pass nextCursor back as ?cursor=, prevCursor as ?before= (null: no page that way). */
export type CursorPage<T> = { data: T[]; nextCursor: string | null; prevCursor: string | null };

/** An optional range of days on a log: `from` inclusive, `to` exclusive (ISO dates or timestamps). */
export const dayRangeQuery = { from: z.coerce.date().optional(), to: z.coerce.date().optional() };
