"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useId, useState } from "react";
import { firstPage, pageCount, pageIndex, queryOf, settle, step, type CursorPages, type Step } from "@/lib/cursor-pages";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const PAGE_SIZES = [10, 20, 30, 40, 50];

/**
 * Pages a list that is already in the browser. Every list endpoint caps its rows on the server,
 * so paging here costs no extra requests.
 */
export function usePaged<T>(rows: T[], initialSize = 20, resetKey?: unknown) {
  const [page, setPage] = useState(0);
  const [size, setSizeState] = useState(initialSize);
  // A new filter (resetKey) goes back to page 1; a reload or poll of the same filter keeps the page.
  const [lastKey, setLastKey] = useState(resetKey);
  if (resetKey !== lastKey) {
    setLastKey(resetKey);
    setPage(0);
  }
  const pages = Math.max(1, Math.ceil(rows.length / size));
  // The list can shrink after a filter or reload; never point past its end.
  const current = Math.min(page, pages - 1);
  const setSize = (next: number) => {
    setSizeState(next);
    setPage(0);
  };
  return { rows: rows.slice(current * size, (current + 1) * size), pager: { page: current, pages, size, total: rows.length, setPage, setSize } };
}

/**
 * Pages a list the server pages with cursors (keyset) from either end: Next and Previous follow the shown page's
 * nextCursor and prevCursor, First opens page 1, Last opens the end (only the remainder when the total is known, so
 * pages line up). There is no jumping to page N: a page's cursor comes from a neighbour. A new filter (resetKey) or
 * page size starts again at page 1. The rules live in lib/cursor-pages.
 */
export function useCursorPaged(resetKey: unknown, initialSize = 20) {
  const [state, setState] = useState<CursorPages>(firstPage);
  const [size, setSizeState] = useState(initialSize);
  const [lastKey, setLastKey] = useState(resetKey);
  if (resetKey !== lastKey) {
    setLastKey(resetKey);
    setState(firstPage);
  }
  const setSize = (next: number) => {
    setSizeState(next);
    setState(firstPage);
  };

  /**
   * TablePager props for the response shown. Pass null cursors while a page loads, so a step cannot reuse the
   * previous page's cursors. `rows` is the shown page's row count (a page emptied by deletions goes back to page 1);
   * `total`, when the list has one, puts "of N" in the footer and lines the last page up with the others.
   */
  const pager = ({ nextCursor, prevCursor, rows, total }: { nextCursor: string | null; prevCursor: string | null; rows: number; total?: number }): Pager => {
    const settled = settle(state, rows);
    if (settled !== state) setState(settled);
    const pages = pageCount(state, size, total, nextCursor);
    return {
      page: pageIndex(state, pages),
      pages,
      size,
      total,
      setSize,
      cursor: {
        atStart: state === firstPage,
        hasPrev: prevCursor !== null,
        hasNext: nextCursor !== null,
        go: (to) => setState((s) => step(s, to, { nextCursor, prevCursor }, size, total)),
      },
    };
  };
  return { query: queryOf(state, size), pager };
}

/**
 * TablePager's props. A list in the browser sets `setPage`; a cursor list sets `cursor` and moves a step at a time.
 * `page` and `pages` are unknown (undefined) on a page reached from the end of a list without a total (a log).
 */
export type Pager = {
  page: number | undefined;
  pages: number | undefined;
  size: number;
  total?: number;
  setSize: (size: number) => void;
  setPage?: (page: number) => void;
  cursor?: { atStart: boolean; hasPrev: boolean; hasNext: boolean; go: (to: Step) => void };
};

/**
 * The data-table footer from the shadcn dashboard-01 block (rows per page, page number, first/previous/
 * next/last), built from shadcn Button, Select and Label as the block does. The shadcn Pagination
 * primitive is a different design (numbered page links), so it is not used here.
 */
export function TablePager({ page, pages, size, total, setPage, setSize, cursor, className }: Pager & { className?: string }) {
  const sizeId = useId();
  const first = cursor ? !cursor.hasPrev : page === 0;
  const last = cursor ? !cursor.hasNext : page === (pages ?? 1) - 1;
  const go = (to: Step) => {
    if (cursor) return cursor.go(to);
    const target = { first: 0, prev: (page ?? 0) - 1, next: (page ?? 0) + 1, last: (pages ?? 1) - 1 }[to];
    setPage?.(target);
  };
  // Nothing to page or resize when every row fits on the smallest page (checked on page 1, not while a page loads).
  if ((cursor ? cursor.atStart : first) && last && (total === undefined || total <= PAGE_SIZES[0]!)) return null;
  const sizes = PAGE_SIZES.includes(size) ? PAGE_SIZES : [...PAGE_SIZES, size].sort((a, b) => a - b);

  return (
    // Inside a card the table runs edge to edge (CardContent drops its padding), so the footer adds its own,
    // lining up with the table's first and last columns.
    <div className={cn("flex items-center justify-between pt-3 in-data-[slot=card]:px-4", className)}>
      <p className="hidden flex-1 text-sm text-muted-foreground tabular-nums lg:flex">
        {total !== undefined && page !== undefined && `${(page * size + 1).toLocaleString()}–${Math.min((page + 1) * size, total).toLocaleString()} of ${total.toLocaleString()}`}
      </p>
      <div className="flex w-full items-center gap-8 lg:w-fit">
        <div className="hidden items-center gap-2 lg:flex">
          <Label htmlFor={sizeId} className="text-sm font-medium">
            Rows per page
          </Label>
          <Select value={String(size)} onValueChange={(v) => setSize(Number(v))}>
            <SelectTrigger id={sizeId} size="sm" className="w-20">
              <SelectValue />
            </SelectTrigger>
            <SelectContent side="top">
              {sizes.map((s) => (
                <SelectItem key={s} value={String(s)}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="flex w-fit items-center justify-center text-sm font-medium tabular-nums">
          {/* A page reached from the end of an uncounted list has no number. */}
          {page === undefined ? (last ? "Last page" : "") : `Page ${page + 1}`}
          {page !== undefined && total !== undefined && pages !== undefined && ` of ${pages.toLocaleString()}`}
        </p>
        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          <Button variant="outline" size="icon-sm" className="hidden lg:inline-flex" disabled={first} onClick={() => go("first")} aria-label="First page">
            <ChevronsLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon-sm" disabled={first} onClick={() => go("prev")} aria-label="Previous page">
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon-sm" disabled={last} onClick={() => go("next")} aria-label="Next page">
            <ChevronRight aria-hidden />
          </Button>
          <Button variant="outline" size="icon-sm" className="hidden lg:inline-flex" disabled={last} onClick={() => go("last")} aria-label="Last page">
            <ChevronsRight aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
