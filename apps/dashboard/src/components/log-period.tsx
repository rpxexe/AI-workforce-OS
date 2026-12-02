"use client";

import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const PERIODS = { all: "All time", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days" } as const;
export type LogPeriod = keyof typeof PERIODS;

/**
 * A period filter for a log. The start is fixed when a period is picked (not on every render), so the request
 * stays the same while paging. `query` is "" for all time, else "&from=<ISO time>".
 */
export function useLogPeriod() {
  const [period, setPeriod] = useState<LogPeriod>("all");
  const [from, setFrom] = useState<string | null>(null);
  const choose = (next: LogPeriod) => {
    setPeriod(next);
    setFrom(next === "all" ? null : new Date(Date.now() - Number(next) * 86_400_000).toISOString());
  };
  return { period, choose, query: from ? `&from=${encodeURIComponent(from)}` : "" };
}

export function LogPeriodSelect({ period, onChange }: { period: LogPeriod; onChange: (period: LogPeriod) => void }) {
  return (
    <Select value={period} onValueChange={(v) => onChange(v as LogPeriod)}>
      <SelectTrigger className="w-36" aria-label="Period">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(PERIODS) as LogPeriod[]).map((p) => (
          <SelectItem key={p} value={p}>
            {PERIODS[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
