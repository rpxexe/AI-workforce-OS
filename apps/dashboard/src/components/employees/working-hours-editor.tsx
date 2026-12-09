"use client";

import type { WorkingHours } from "@workforce/shared";
import { useMemo } from "react";
import { DAY_LABELS } from "@/components/employees/meta";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

/** Time zone and per-day hours; `issues` are keyed like the schema's paths ("timezone", "days.0.end"). */
export function WorkingHoursEditor({ value, onChange, issues = {}, idPrefix = "" }: { value: WorkingHours; onChange: (next: WorkingHours) => void; issues?: Record<string, string>; idPrefix?: string }) {
  const timeZones = useMemo(() => {
    const zones = Intl.supportedValuesOf("timeZone");
    // The saved zone may be an alias (e.g. "UTC") that the browser's list leaves out.
    return zones.includes(value.timezone) ? zones : [value.timezone, ...zones];
  }, [value.timezone]);
  const setDay = (index: number, patch: Partial<WorkingHours["days"][number]>) =>
    onChange({ ...value, days: value.days.map((d, i) => (i === index ? { ...d, ...patch } : d)) });
  const zoneError = issues.timezone;

  return (
    <>
      <div className="flex flex-col gap-1.5 sm:max-w-xs">
        <Label htmlFor={`${idPrefix}timezone`}>Time zone</Label>
        <Select value={value.timezone} onValueChange={(timezone) => onChange({ ...value, timezone })}>
          <SelectTrigger id={`${idPrefix}timezone`} className="w-full" {...(zoneError ? { "aria-invalid": true as const, "aria-describedby": `${idPrefix}timezone-error` } : {})}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {timeZones.map((zone) => (
              <SelectItem key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {zoneError && (
          <p id={`${idPrefix}timezone-error`} className="text-sm text-destructive">
            {zoneError}
          </p>
        )}
      </div>

      <ul className="flex flex-col divide-y">
        {value.days.map((d, i) => {
          const error = issues[`days.${i}.end`] ?? issues[`days.${i}.start`];
          const label = DAY_LABELS[d.day];
          return (
            <li key={d.day} className="flex flex-col gap-1 py-2.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex w-36 items-center gap-3">
                  <Switch id={`${idPrefix}day-${d.day}`} checked={d.enabled} onCheckedChange={(enabled) => setDay(i, { enabled })} />
                  <Label htmlFor={`${idPrefix}day-${d.day}`}>{label}</Label>
                </div>
                {d.enabled ? (
                  <div className="flex items-center gap-2">
                    <Input type="time" aria-label={`${label} start`} value={d.start} onChange={(e) => setDay(i, { start: e.target.value })} className="w-28" />
                    <span className="text-sm text-muted-foreground">to</span>
                    <Input type="time" aria-label={`${label} end`} value={d.end} onChange={(e) => setDay(i, { end: e.target.value })} className="w-28" aria-invalid={error ? true : undefined} />
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">Off</span>
                )}
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}
