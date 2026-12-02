// Where a cursor-paged list is and how to ask for it. A page is reached from the first page (Next, with the shown page's
// nextCursor), from the last page (Previous, with its prevCursor), or directly (First, Last). `page` counts from the
// front, or from the end once Last was used (`fromEnd`): without a total, the front number of such a page is unknown.
// Plain functions, no React, so the paging rules are tested on their own (cursor-pages.test.ts).

export type CursorRequest = { cursor?: string; before?: string; last?: { limit: number } };
export type CursorPages = { request: CursorRequest; page: number; fromEnd: boolean };
/** The cursors of the page shown (null: no page that way). */
export type Shown = { nextCursor: string | null; prevCursor: string | null };
export type Step = "first" | "prev" | "next" | "last";

export const firstPage: CursorPages = { request: {}, page: 0, fromEnd: false };

/**
 * Moves one step. Next and Previous follow the shown page's cursors and do nothing without one. Previous onto page 1
 * opens the real first page (no cursor), so rows added since show up. Last asks for the remainder when the total is
 * known (45 rows, 20 a page: the last 5), so its pages line up with the ones reached from the front.
 */
export function step(s: CursorPages, to: Step, shown: Shown, size: number, total?: number): CursorPages {
  switch (to) {
    case "first":
      return firstPage;
    case "last":
      return { request: { last: { limit: total ? total % size || size : size } }, page: 0, fromEnd: true };
    case "next":
      if (!shown.nextCursor) return s;
      return { request: { cursor: shown.nextCursor }, page: s.fromEnd ? Math.max(0, s.page - 1) : s.page + 1, fromEnd: s.fromEnd };
    case "prev":
      if (!shown.prevCursor) return s;
      if (!s.fromEnd && s.page <= 1) return firstPage;
      return { request: { before: shown.prevCursor }, page: s.fromEnd ? s.page + 1 : s.page - 1, fromEnd: s.fromEnd };
  }
}

/** The query string for the page: ?limit= and the cursor, before or last that opens it. */
export function queryOf(s: CursorPages, size: number) {
  const { cursor, before, last } = s.request;
  if (last) return `limit=${last.limit}&last=1`;
  return `limit=${size}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${before ? `&before=${encodeURIComponent(before)}` : ""}`;
}

/** Pages in all: from the total when known; otherwise the pages reached from the front (plus one if more exist), or unknown from the end. */
export function pageCount(s: CursorPages, size: number, total: number | undefined, nextCursor: string | null): number | undefined {
  if (total !== undefined) return Math.max(1, Math.ceil(total / size), s.fromEnd ? s.page + 1 : s.page + 1 + (nextCursor ? 1 : 0));
  return s.fromEnd ? undefined : s.page + 1 + (nextCursor ? 1 : 0);
}

/** The page's number from the front (0-based), or undefined when it was reached from the end and the total is unknown. */
export const pageIndex = (s: CursorPages, pages: number | undefined) => (!s.fromEnd ? s.page : pages === undefined ? undefined : Math.max(0, pages - 1 - s.page));

/** A page emptied by deletions (anywhere but page 1) goes back to page 1; otherwise nothing changes. */
export const settle = (s: CursorPages, rows: number): CursorPages => (rows === 0 && s !== firstPage ? firstPage : s);
