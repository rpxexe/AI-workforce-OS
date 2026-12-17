"use client";

import { useRefreshing } from "@/lib/api";

/**
 * A line on the header's bottom edge while the page re-reads data it already shows. Quick refreshes end before it appears.
 * The header must be positioned (sticky or relative).
 */
export function RefreshLine() {
  if (!useRefreshing()) return null;
  return (
    <span role="status" aria-label="Refreshing" className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 animate-in fade-in delay-300 fill-mode-both">
      <span className="block size-full animate-pulse bg-primary motion-reduce:animate-none" />
    </span>
  );
}
