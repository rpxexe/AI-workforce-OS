"use client";

// The call log's extra filters (in a popover) and saved views (a menu). The filters are one object, keyed by
// CALL_VIEW_KEYS, so a saved view is applied in one step.
import { useAuth } from "@/lib/auth-client";
import { ADMIN_ROLE, LEAD_STATUS_LABELS, LEAD_STATUSES, SENTIMENTS, type CALL_VIEW_KEYS, type SavedCallView } from "@workforce/shared";
import { Bookmark, Check, ListFilter, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useApi, useApiQuery } from "@/lib/api";

export type ViewFilters = Partial<Record<(typeof CALL_VIEW_KEYS)[number], string>>;

const ANY = "any";
/** The filters this popover owns; the rest are on the page. */
const MORE = ["leadStatus", "sentiment", "quality", "transferred", "minSec", "maxSec", "variable"] as const;

/** Lead status, sentiment, transferred, talk time and an extracted value. */
export function MoreFilters({ value, onChange }: { value: ViewFilters; onChange: (next: ViewFilters) => void }) {
  const set = (key: keyof ViewFilters, v: string | undefined) => onChange({ ...value, [key]: v || undefined });
  const count = MORE.filter((k) => value[k]).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <ListFilter aria-hidden /> More filters
          {count > 0 && <Badge variant="secondary">{count}</Badge>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="filter-lead">Lead status</Label>
          <Select value={value.leadStatus ?? ANY} onValueChange={(v) => set("leadStatus", v === ANY ? undefined : v)}>
            <SelectTrigger id="filter-lead" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Any</SelectItem>
              {LEAD_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-sentiment">Sentiment</Label>
          <Select value={value.sentiment ?? ANY} onValueChange={(v) => set("sentiment", v === ANY ? undefined : v)}>
            <SelectTrigger id="filter-sentiment" className="w-full capitalize">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Any</SelectItem>
              {SENTIMENTS.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-quality">Quality score</Label>
          <Select value={value.quality ?? ANY} onValueChange={(v) => set("quality", v === ANY ? undefined : v)}>
            <SelectTrigger id="filter-quality" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Any</SelectItem>
              <SelectItem value="failed">Failed a check</SelectItem>
              <SelectItem value="passed">Passed every check</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="filter-min">Min. seconds</Label>
            <Input id="filter-min" type="number" min={0} inputMode="numeric" value={value.minSec ?? ""} onChange={(e) => set("minSec", e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="filter-max">Max. seconds</Label>
            <Input id="filter-max" type="number" min={0} inputMode="numeric" value={value.maxSec ?? ""} onChange={(e) => set("maxSec", e.target.value)} />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="filter-variable">Extracted value</Label>
          <Input id="filter-variable" placeholder="budget=50000" value={value.variable ?? ""} onChange={(e) => set("variable", e.target.value)} aria-describedby="filter-variable-hint" />
          <p id="filter-variable-hint" className="text-xs text-muted-foreground">
            A variable from the after-call analysis, as name=value.
          </p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="filter-transferred">Transferred to a person</Label>
          <Switch id="filter-transferred" checked={value.transferred === "true"} onCheckedChange={(on) => set("transferred", on ? "true" : undefined)} />
        </div>
        {count > 0 && (
          <Button variant="ghost" size="sm" className="self-start" onClick={() => onChange(Object.fromEntries(Object.entries(value).filter(([k]) => !(MORE as readonly string[]).includes(k))))}>
            Clear these filters
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The workspace's saved views: apply one, save the current filters, delete your own (admins: any). */
export function SavedViews({ workspaceId, value, onApply }: { workspaceId: string; value: ViewFilters; onApply: (filters: ViewFilters) => void }) {
  const api = useApi();
  const { userId, orgRole } = useAuth();
  const path = `/workspaces/${workspaceId}/call-views`;
  const views = useApiQuery<SavedCallView[]>(path);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const same = (v: SavedCallView) => JSON.stringify(Object.entries(v.filters).sort()) === JSON.stringify(Object.entries(value).filter(([, x]) => x).sort());
  const active = views.data?.find(same);
  const canDelete = (v: SavedCallView) => v.createdBy === userId || orgRole === ADMIN_ROLE;

  const save = async () => {
    setSaving(true);
    try {
      await api(path, { method: "POST", body: { name, filters: Object.fromEntries(Object.entries(value).filter(([, x]) => x)) }, toast: "View saved" });
      setNaming(false);
      setName("");
      views.reload();
    } catch {
      // The toast said why.
    } finally {
      setSaving(false);
    }
  };
  const remove = (v: SavedCallView) =>
    void api(`${path}/${v.id}`, { method: "DELETE", toast: "View deleted" })
      .then(views.reload)
      .catch(() => {});

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <Bookmark aria-hidden /> {active ? active.name : "Views"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Saved views</DropdownMenuLabel>
          {views.data?.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No views yet.</p>}
          {views.data?.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onApply(v.filters)}>
              <Check className={active?.id === v.id ? "opacity-100" : "opacity-0"} aria-hidden />
              <span className="truncate">{v.name}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setNaming(true)}>Save current filters…</DropdownMenuItem>
          {active && canDelete(active) && (
            <DropdownMenuItem variant="destructive" onSelect={() => remove(active)}>
              <Trash2 aria-hidden /> Delete “{active.name}”
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save this view</DialogTitle>
            <DialogDescription>Everyone in the workspace sees saved views. Date ranges stay relative, so “7 days” always means the last 7 days.</DialogDescription>
          </DialogHeader>
          <form
            id="save-view"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="grid gap-1.5"
          >
            <Label htmlFor="view-name">Name</Label>
            <Input id="view-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus placeholder="Hot leads this week" />
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNaming(false)}>
              Cancel
            </Button>
            <Button type="submit" form="save-view" disabled={saving || name.trim() === ""}>
              Save view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
