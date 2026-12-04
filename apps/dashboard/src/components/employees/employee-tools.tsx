"use client";

import { MEETING_REMINDER_MAX, toolConfigSchemas, type EmployeeTool, type ToolInfo, type ToolName } from "@workforce/shared";
import {
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ChevronRight,
  Globe,
  Info,
  ListTodo,
  Mail,
  MessageCircle,
  MessageSquareText,
  PhoneCall,
  PhoneOff,
  Settings2,
  StickyNote,
  Target,
  UserPen,
  UserSearch,
  Webhook,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ReminderPicker } from "@/components/reminder-picker";
import { useApi, useApiQuery } from "@/lib/api";
import { groupTools, HAS_SETTINGS, needsSetup, toolCopy, type ToolGroup } from "./tool-catalog.ts";
import { fromConfig, toConfig, type ToolDraft } from "./tool-config.ts";
import { ToolSettings } from "./tool-settings.tsx";

type Draft = Record<ToolName, ToolDraft>;

const ICONS: Partial<Record<ToolName, LucideIcon>> = {
  calendar_book_meeting: CalendarPlus,
  calendar_check_availability: CalendarCheck,
  calendar_reschedule: CalendarClock,
  calendar_cancel: CalendarX,
  lookup_customer: UserSearch,
  update_customer: UserPen,
  create_note: StickyNote,
  create_task: ListTodo,
  capture_lead: Target,
  send_email: Mail,
  send_sms: MessageSquareText,
  send_whatsapp: MessageCircle,
  schedule_callback: PhoneCall,
  end_call: PhoneOff,
  run_workflow: Workflow,
  http_request: Globe,
  send_webhook: Webhook,
};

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

/** Adds or removes one key of a set held in state. */
const toggled = <T,>(set: Set<T>, key: T, open: boolean) => {
  const next = new Set(set);
  if (open) next.add(key);
  else next.delete(key);
  return next;
};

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
  const groups = groupTools(catalog);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<ToolName, string>>>({});
  const [saving, setSaving] = useState(false);
  // Groups with a tool already on start open; settings start closed.
  const [openGroups, setOpenGroups] = useState(() => new Set(groups.filter((g) => g.tools.some((t) => initial[t.name].on)).map((g) => g.group)));
  const [openSettings, setOpenSettings] = useState(() => new Set<ToolName>());
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  const onCount = catalog.filter((t) => draft[t.name].on).length;

  const update = (name: ToolName, patch: Partial<ToolDraft>) => setDraft((d) => ({ ...d, [name]: { ...d[name], ...patch } }));

  const switchTool = (name: ToolName, on: boolean) => {
    update(name, { on });
    // A tool that cannot be saved as it stands shows its settings straight away.
    if (on && HAS_SETTINGS.has(name) && needsSetup(name, { ...draft[name], on })) setOpenSettings((s) => toggled(s, name, true));
  };

  const save = async () => {
    const tools = catalog.filter((t) => draft[t.name].on).map((t) => ({ name: t.name, config: toConfig(t.name, draft[t.name]) }));
    // The same schemas the API validates with.
    const invalid: Partial<Record<ToolName, string>> = Object.fromEntries(
      tools.flatMap(({ name, config }) => {
        const parsed = toolConfigSchemas[name].safeParse(config);
        return parsed.success ? [] : [[name, parsed.error.issues[0]?.message ?? "Check these settings"]];
      }),
    );
    setErrors(invalid);
    const failed = Object.keys(invalid) as ToolName[];
    if (failed.length > 0) {
      // Open where the problem is, so the message is visible.
      setOpenSettings((s) => new Set([...s, ...failed]));
      setOpenGroups((g) => new Set([...g, ...groups.filter((x) => x.tools.some((t) => failed.includes(t.name))).map((x) => x.group)]));
      return;
    }
    setSaving(true);
    try {
      onSaved(await api<EmployeeTool[]>(path, { method: "PUT", body: { tools }, toast: "Tools saved" }));
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canEdit || saving;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{onCount}</span> of {catalog.length} tools on
      </p>
      <div className="flex flex-col gap-2">
        {groups.map(({ group, tools }) => (
          <ToolGroupSection
            key={group}
            group={group}
            on={tools.filter((t) => draft[t.name].on).length}
            open={openGroups.has(group)}
            onOpenChange={(open) => setOpenGroups((g) => toggled(g, group, open))}
          >
            {tools.map((tool) => {
              const d = draft[tool.name];
              const fieldError = errors[tool.name];
              const settingsOpen = d.on && HAS_SETTINGS.has(tool.name) && openSettings.has(tool.name);
              return (
                <ToolRow
                  key={tool.name}
                  tool={tool}
                  on={d.on}
                  disabled={disabled}
                  onSwitch={(on) => switchTool(tool.name, on)}
                  settingsOpen={settingsOpen}
                  onSettingsChange={HAS_SETTINGS.has(tool.name) && d.on ? (open) => setOpenSettings((s) => toggled(s, tool.name, open)) : undefined}
                  error={fieldError}
                >
                  <InlineSettings name={tool.name} d={d} update={(patch) => update(tool.name, patch)} disabled={disabled} invalid={fieldError !== undefined} />
                  <ToolSettings name={tool.name} workspaceId={workspaceId} d={d} update={(patch) => update(tool.name, patch)} disabled={disabled} invalid={fieldError !== undefined} />
                </ToolRow>
              );
            })}
          </ToolGroupSection>
        ))}
      </div>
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

function ToolGroupSection({
  group,
  on,
  open,
  onOpenChange,
  children,
}: {
  group: ToolGroup;
  on: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="rounded-md border">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="h-auto w-full justify-between rounded-md px-3 py-2.5">
          <span className="flex items-center gap-2 text-sm font-medium">
            <ChevronRight className={`size-4 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
            {group}
          </span>
          <span className={`text-xs ${on > 0 ? "text-foreground" : "text-muted-foreground"}`}>{on > 0 ? `${on} on` : "Off"}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col border-t">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ToolRow({
  tool,
  on,
  disabled,
  onSwitch,
  settingsOpen,
  onSettingsChange,
  error,
  children,
}: {
  tool: ToolInfo;
  on: boolean;
  disabled: boolean;
  onSwitch: (on: boolean) => void;
  settingsOpen: boolean;
  /** Set when this tool has settings and is on. */
  onSettingsChange?: (open: boolean) => void;
  error?: string;
  children: React.ReactNode;
}) {
  const copy = toolCopy(tool);
  const Icon = ICONS[tool.name] ?? Wrench;
  const switchId = `tool-${tool.name}`;
  const errorId = `${switchId}-error`;
  return (
    <Collapsible open={settingsOpen} onOpenChange={onSettingsChange} className="border-b last:border-b-0">
      <Item size="sm" className="rounded-none">
        <ItemMedia variant="icon">
          <Icon aria-hidden />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle>
            <Label htmlFor={switchId} className="cursor-pointer font-medium">
              {copy.label}
            </Label>
            {tool.permissions.length > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-5 text-muted-foreground" aria-label={`What ${copy.label} is allowed to do`}>
                    <Info className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="font-mono text-xs">{tool.permissions.join(", ")}</p>
                </TooltipContent>
              </Tooltip>
            )}
          </ItemTitle>
          {copy.blurb && <ItemDescription>{copy.blurb}</ItemDescription>}
        </ItemContent>
        <ItemActions>
          {onSettingsChange && (
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="text-muted-foreground" aria-label={`${copy.label} settings`}>
                <Settings2 className="size-4" />
                <span className="hidden sm:inline">Settings</span>
              </Button>
            </CollapsibleTrigger>
          )}
          <Switch id={switchId} checked={on} disabled={disabled} onCheckedChange={onSwitch} aria-describedby={error ? errorId : undefined} />
        </ItemActions>
      </Item>
      {error && (
        <p id={errorId} className="px-4 pb-3 text-xs text-destructive">
          {error}
        </p>
      )}
      <CollapsibleContent>
        <div className="flex flex-col gap-3 bg-muted/40 px-4 py-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Settings of the tools that predate tool-settings.tsx. */
function InlineSettings({ name, d, update, disabled, invalid }: { name: ToolName; d: ToolDraft; update: (patch: Partial<ToolDraft>) => void; disabled: boolean; invalid: boolean }) {
  if (name === "http_request")
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tool-http-hosts" className="text-xs">
          Approved hosts, one per line
        </Label>
        <Textarea
          id="tool-http-hosts"
          value={d.hosts}
          onChange={(e) => update({ hosts: e.target.value })}
          disabled={disabled}
          placeholder="api.example.com"
          rows={2}
          aria-invalid={invalid}
          className="font-mono text-sm sm:max-w-sm"
        />
      </div>
    );
  if (name === "calendar_book_meeting")
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tool-calendar-reminder" className="text-xs">
          Remind the customer before the meeting
        </Label>
        <ReminderPicker
          id="tool-calendar-reminder"
          label="Meeting reminder"
          value={d.reminderMinutes}
          onChange={(reminderMinutes) => update({ reminderMinutes })}
          presets={[
            [0, "Off"],
            [15, "15 min"],
            [60, "1 hour"],
            [180, "3 hours"],
            [1440, "1 day"],
          ]}
          max={MEETING_REMINDER_MAX}
          disabled={disabled}
          invalid={invalid}
        />
        <p className="text-xs text-muted-foreground">Emailed to the attendee when the meeting was booked with their email address.</p>
      </div>
    );
  if (name === "send_webhook")
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tool-webhook-url" className="text-xs">
          Webhook URL
        </Label>
        <Input
          id="tool-webhook-url"
          value={d.url}
          onChange={(e) => update({ url: e.target.value })}
          disabled={disabled}
          placeholder="https://hooks.example.com/ai-employee"
          aria-invalid={invalid}
          className="font-mono text-sm sm:max-w-sm"
        />
      </div>
    );
  return null;
}
