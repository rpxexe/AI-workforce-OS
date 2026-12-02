"use client";

import type { StatusSummary } from "@workforce/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { badgeView, TONE_DOT } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");
const REFRESH_MS = 60_000;

/** The footer's live status: fetched on mount and every minute; a failed fetch reads "Status unavailable". */
export function StatusBadge() {
  const [result, setResult] = useState<StatusSummary | "error" | "loading">("loading");
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`${API}/status/summary`, { signal: AbortSignal.timeout(10_000) })
        .then((res) => (res.ok ? (res.json() as Promise<StatusSummary>) : Promise.reject(new Error(String(res.status)))))
        .then((summary) => alive && setResult(summary))
        .catch(() => alive && setResult("error"));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const { label, tone } = badgeView(result);
  return (
    <Badge variant="outline" className="gap-2 rounded-full px-3 py-1 text-sm font-normal" asChild>
      <Link href="/status" aria-live="polite">
        <span aria-hidden className={cn("size-2 rounded-full", TONE_DOT[tone])} />
        {label}
      </Link>
    </Badge>
  );
}
