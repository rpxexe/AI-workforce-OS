"use client";

import { MEETING_REMINDER_MAX, toolConfigSchemas, type EmployeeTool, type ToolInfo, type ToolName } from "@workforce/shared";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ReminderPicker } from "@/components/reminder-picker";
import { useApi, useApiQuery } from "@/lib/api";
import { fromConfig, toConfig, type ToolDraft } from "./tool-config.ts";
import { ToolSettings } from "./tool-settings.tsx";

type Draft = Record<ToolName, ToolDraft>;

const draftFrom = (catalog: ToolInfo[], granted: EmployeeTool[]) =>
  Object.fromEntries(
    catalog.map((tool) => {
      const grant = granted.find((g) => g.name === tool.name);
      return [tool.name, { ...fromConfig(tool.name, grant?.config ?? {}), on: grant !== undefined }];
    }),
  ) as Draft;

/** The tool catalog, with a switch on each to grant it to this employee, and each tool's settings. */
export function EmployeeTools({ workspaceId, employeeId, canEdit }: { workspaceId: string; employeeId: string; canEdit: boolean }) {
  const grantsPath = `/workspaces/${workspaceId}/employees/${employeeId}/tools`;
  const catalog = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const granted = useApiQuery<EmployeeTool[]>(grantsPath);
  const [version, setVersion] = useState(0);

  const loadError = catalog.error ?? granted.error;
  if (loadError) return <p className="text-sm text-destructive">{loadError.message}</p>;
  if (!catalog.data || !granted.data) return <Skeleton className="h-24 w-full" />;
  return (
    <ToolsForm
      workspaceId={workspaceId}
      // Re-keyed after each save so the form starts again from what was stored.
      key={version}
      path={grantsPath}
      catalog={catalog.data}
      initial={draftFrom(catalog.data, granted.data)}
      canEdit={canEdit}
      onSaved={(tools) => {
        granted.setData(tools);
        setVersion((v) => v + 1);
      }}
    />
  );
}

function ToolsForm({
  workspaceId,
  path,
  catalog,
  initial,
  canEdit,
  onSaved,
}: {
  workspaceId: string;
  path: string;
  catalog: ToolInfo[];
  initial: Draft;
  canEdit: boolean;
  onSaved: (tools: EmployeeTool[]) => void;
}) {
  const api = useApi();
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<ToolName, string>>>({});
  const [saving, setSaving] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);

  const update = (name: ToolName, patch: Partial<ToolDraft>) => setDraft((d) => ({ ...d, [name]: { ...d[name], ...patch } }));

  const save = async () => {
    const tools = catalog.filter((t) => draft[t.name].on).map((t) => ({ name: t.name, config: toConfig(t.name, draft[t.name]) }));
    // The same schemas the API validates with.
    const invalid = Object.fromEntries(
      tools.flatMap(({ name, config }) => {
        const parsed = toolConfigSchemas[name].safeParse(config);
        return parsed.success ? [] : [[name, parsed.error.issues[0]?.message ?? "Check these settings"]];
      }),
    );
    setErrors(invalid);
    if (Object.keys(invalid).length > 0) return;
    setSaving(true);
    try {
      onSaved(await api<EmployeeTool[]>(path, { method: "PUT", body: { tools }, toast: "Tools saved" }));
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-4">
        {catalog.map((tool) => {
          const d = draft[tool.name];
          const fieldError = errors[tool.name];
          return (
            <li key={tool.name} className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                <Label htmlFor={`tool-${tool.name}`} className="flex min-w-0 flex-col items-start gap-1 font-normal">
                  <span className="text-sm font-medium">{tool.title}</span>
                  <span className="text-xs text-muted-foreground">{tool.description}</span>
                  <span className="flex flex-wrap gap-1">
                    {tool.permissions.map((p) => (
                      <Badge key={p} variant="outline" className="font-mono text-[11px]">
                        {p}
                      </Badge>
                    ))}
                  </span>
                </Label>
                <Switch
                  id={`tool-${tool.name}`}
                  checked={d.on}
                  disabled={!canEdit || saving}
                  onCheckedChange={(on) => update(tool.name, { on })}
                />
              </div>
              {d.on && tool.name === "http_request" && (
                <div className="flex flex-col gap-1.5 pl-0.5">
                  <Label htmlFor="tool-http-hosts" className="text-xs">
                    Approved hosts, one per line
                  </Label>
                  <Textarea
                    id="tool-http-hosts"
                    value={d.hosts}
                    onChange={(e) => update(tool.name, { hosts: e.target.value })}
                    disabled={!canEdit || saving}
                    placeholder="api.example.com"
                    rows={2}
                    aria-invalid={fieldError !== undefined}
                    aria-describedby={fieldError ? "tool-http-error" : undefined}
                    className="font-mono text-sm sm:max-w-sm"
                  />
                </div>
              )}
              {d.on && tool.name === "calendar_book_meeting" && (
                <div className="flex flex-col gap-1.5 pl-0.5">
                  <Label htmlFor="tool-calendar-reminder" className="text-xs">
                    Remind the customer before the meeting
                  </Label>
                  <ReminderPicker
                    id="tool-calendar-reminder"
                    label="Meeting reminder"
                    value={d.reminderMinutes}
                    onChange={(reminderMinutes) => update(tool.name, { reminderMinutes })}
                    presets={[
                      [0, "Off"],
                      [15, "15 min"],
                      [60, "1 hour"],
                      [180, "3 hours"],
                      [1440, "1 day"],
                    ]}
                    max={MEETING_REMINDER_MAX}
                    disabled={!canEdit || saving}
                    invalid={fieldError !== undefined}
                  />
                  <p className="text-xs text-muted-foreground">Emailed to the attendee when the meeting was booked with their email address.</p>
                </div>
              )}
              {d.on && tool.name === "send_webhook" && (
                <div className="flex flex-col gap-1.5 pl-0.5">
                  <Label htmlFor="tool-webhook-url" className="text-xs">
                    Webhook URL
                  </Label>
                  <Input
                    id="tool-webhook-url"
                    value={d.url}
                    onChange={(e) => update(tool.name, { url: e.target.value })}
                    disabled={!canEdit || saving}
                    placeholder="https://hooks.example.com/ai-employee"
                    aria-invalid={fieldError !== undefined}
                    aria-describedby={fieldError ? "tool-webhook-error" : undefined}
                    className="font-mono text-sm sm:max-w-sm"
                  />
                </div>
              )}
              {d.on && (
                <ToolSettings name={tool.name} workspaceId={workspaceId} d={d} update={(patch) => update(tool.name, patch)} disabled={!canEdit || saving} invalid={fieldError !== undefined} />
              )}
              {fieldError && (
                <p id={tool.name === "http_request" ? "tool-http-error" : "tool-webhook-error"} className="text-xs text-destructive">
                  {fieldError}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">Changes apply to the next message; they are not part of a version.</p>
        {canEdit && (
          <Button size="sm" onClick={save} disabled={!changed || saving}>
            {saving ? "Saving" : "Save tools"}
          </Button>
        )}
      </div>
    </div>
  );
}
