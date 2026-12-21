"use client";

import { PLATFORM_AUDIT_CATEGORIES, type PlatformAuditCategory, type PlatformAuditEntry, type PlatformAuditPage } from "@workforce/shared";
import { Building2, ClipboardCheck, History, LogIn, ShieldUser, SlidersHorizontal, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RelativeTime } from "@/components/customers/meta";
import { PlatformAvatar } from "@/components/platform/meta";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";

const ACTIONS: Record<string, string> = {
  login_succeeded: "Signed in",
  login_failed: "Failed sign-in",
  locked: "Account locked",
  logout: "Signed out",
  enrolled: "Set up their account",
  password_changed: "Changed password",
  recovery_codes_regenerated: "New recovery codes",
  recovery_code_used: "Used a recovery code",
  admin_invited: "Invited an admin",
  two_factor_reset: "Reset an admin's 2FA",
  admin_disabled: "Disabled an admin",
  admin_deleted: "Deleted an admin",
  admin_enabled: "Enabled an admin",
  suspend: "Suspended",
  reinstate: "Reinstated",
  set_limits: "Changed limits",
  delete_requested: "Deletion requested",
  deleted: "Deleted",
  viewed_detail: "Viewed",
  marketplace_reviewer_granted: "Made a marketplace reviewer",
  marketplace_reviewer_revoked: "Removed a marketplace reviewer",
  admin_permissions_changed: "Changed what an admin may do",
  owner_granted: "Made an owner",
  owner_removed: "Removed an owner",
  default_provider_changed: "Changed a default provider",
  default_provider_removed: "Removed a default provider",
  prices_changed: "Changed prices",
  tax_changed: "Changed GST details",
  app_controls_changed: "Changed app controls",
  marketplace_version_approved: "Approved a marketplace version",
  marketplace_version_rejected: "Rejected a marketplace version",
  marketplace_listing_suspended: "Suspended a marketplace listing",
  marketplace_listing_reinstated: "Reinstated a marketplace listing",
  marketplace_report_resolved: "Resolved a marketplace report",
};

const CATEGORIES: Record<PlatformAuditCategory, { label: string; icon: LucideIcon }> = {
  signins: { label: "Sign-ins", icon: LogIn },
  organizations: { label: "Organizations", icon: Building2 },
  admins: { label: "Admins", icon: ShieldUser },
  settings: { label: "App settings", icon: SlidersHorizontal },
  marketplace: { label: "Marketplace", icon: ClipboardCheck },
};
const categoryOf = (action: string) =>
  (Object.keys(PLATFORM_AUDIT_CATEGORIES) as PlatformAuditCategory[]).find((c) => (PLATFORM_AUDIT_CATEGORIES[c] as readonly string[]).includes(action));

/** Actions that took something away or went wrong are red; ones that restored or approved something are green. */
const DANGER = new Set(["login_failed", "locked", "suspend", "delete_requested", "deleted", "admin_disabled", "admin_deleted", "two_factor_reset", "marketplace_listing_suspended", "marketplace_version_rejected", "marketplace_reviewer_revoked", "owner_removed", "default_provider_removed"]);
const GOOD = new Set(["reinstate", "admin_enabled", "enrolled", "marketplace_version_approved", "marketplace_listing_reinstated", "marketplace_reviewer_granted"]);
const toneOf = (action: string) => (DANGER.has(action) ? "bg-destructive/10 text-destructive" : GOOD.has(action) ? "bg-success/10 text-success" : "bg-muted text-muted-foreground");

/** What a platform admin did; the detail is metadata (a reason, limit values), never customer content. */
export function AuditTable({ rows, showOrganization = false }: { rows: PlatformAuditEntry[]; showOrganization?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Action</TableHead>
          {showOrganization && <TableHead className="hidden md:table-cell">Organization</TableHead>}
          <TableHead className="hidden lg:table-cell">By</TableHead>
          <TableHead className="text-right">When</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const Icon = CATEGORIES[categoryOf(r.action) ?? "admins"].icon;
          const detail = describe(r);
          const actor = r.actorEmail ?? (r.actorId === "cli" ? "Server command line" : r.actorId === "clerk-webhook" ? "Clerk" : r.actorId.startsWith("user_") ? "The organization's owner" : r.actorId);
          return (
            <TableRow key={r.id}>
              <TableCell className="max-w-80">
                <span className="flex min-w-0 items-center gap-3">
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", toneOf(r.action))}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{ACTIONS[r.action] ?? r.action}</span>
                    {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
                  </span>
                </span>
              </TableCell>
              {showOrganization && (
                <TableCell className="hidden max-w-56 md:table-cell">
                  {r.organizationId ? (
                    <Link href={`/platform/organizations/${encodeURIComponent(r.organizationId)}`} className="flex min-w-0 items-center gap-2 hover:underline">
                      <PlatformAvatar name={r.organizationName ?? "?"} kind="organization" className="size-6" />
                      <span className="truncate">{r.organizationName ?? r.organizationId}</span>
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Platform</span>
                  )}
                </TableCell>
              )}
              <TableCell className="hidden max-w-56 lg:table-cell">
                <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                  <PlatformAvatar name={actor} kind="person" className="size-6" />
                  <span className="truncate">{actor}</span>
                </span>
              </TableCell>
              <TableCell className="text-right text-muted-foreground">
                <RelativeTime iso={r.createdAt} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function describe(r: PlatformAuditEntry) {
  const d = r.detail ?? {};
  if (r.action === "suspend" || r.action === "marketplace_listing_suspended") return String(d.reason ?? "");
  if (r.action === "set_limits") {
    const after = Object.entries((d.after ?? {}) as Record<string, number>);
    return after.length ? after.map(([k, v]) => `${k} ${v}`).join(", ") : "Back to the plan's limits";
  }
  if (r.action === "deleted") return "All its data was removed";
  if (["admin_invited", "two_factor_reset", "admin_disabled", "admin_enabled", "admin_deleted", "marketplace_reviewer_granted", "marketplace_reviewer_revoked", "owner_granted", "owner_removed"].includes(r.action)) return String(d.email ?? "");
  if (r.action === "admin_permissions_changed") return `${String(d.email ?? "")}: ${(d.after as string[] | undefined)?.join(", ") || "view only"}`;
  if (r.action.startsWith("default_provider_")) return [d.type, d.after ?? "back to .env", d.model].filter(Boolean).join(" · ");
  if (r.action === "prices_changed") return !r.detail ? "" : d.after ? `Markup ${Math.round((d.after as { markup: number }).markup * 1000) / 10}%` : "Back to the server's .env";
  if (r.action === "tax_changed") return !r.detail ? "" : d.after ? `GSTIN ${(d.after as { gstin: string }).gstin}` : "GST off";
  if (r.action === "app_controls_changed") {
    const c = d.after as { signupsOpen: boolean; aiPaused: boolean };
    return `Sign-ups ${c.signupsOpen ? "open" : "closed"}, AI answers ${c.aiPaused ? "paused" : "on"}`;
  }
  if (r.action === "marketplace_version_approved" || r.action === "marketplace_version_rejected") return [d.version, d.notes].filter(Boolean).join(" · ");
  if (r.action === "marketplace_report_resolved") return String(d.resolution ?? "");
  if (r.action === "login_failed") return `At the ${String(d.stage ?? "")} step`;
  if (r.ip && categoryOf(r.action) === "signins") return `From ${r.ip}`;
  return "";
}

type Filter = PlatformAuditCategory | "all";

// Stands in for the real log so Skullet can draw a skeleton the shape of this table; never shown as data.
export const AUDIT_SAMPLE: PlatformAuditPage = {
  data: Array.from({ length: 8 }, (_, i) => ({
    id: `sample-${i}`,
    actorId: "admin",
    actorEmail: "admin@example.com",
    action: "login_succeeded",
    ip: "10.0.0.1",
    organizationId: "org_sample",
    organizationName: "Sample organization",
    detail: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  })),
  nextCursor: null,
  prevCursor: null,
};

/** The audit log, paged by cursor and filtered by category on the server; one organization's entries when `organizationId` is given. */
export function AuditLog({ organizationId }: { organizationId?: string }) {
  const [category, setCategory] = useState<Filter>("all");
  const paged = useCursorPaged(`${organizationId ?? "all"}:${category}`);
  const filter = `${organizationId ? `organizationId=${encodeURIComponent(organizationId)}&` : ""}${category === "all" ? "" : `category=${category}&`}`;
  const { data, error, loading, reload } = useApiQuery<PlatformAuditPage>(`/platform/audit?${filter}${paged.query}`, { keepPrevious: true });
  const pager = paged.pager({ nextCursor: loading ? null : (data?.nextCursor ?? null), prevCursor: loading ? null : (data?.prevCursor ?? null), rows: loading ? 1 : (data?.data.length ?? 1) });

  return (
    <div className="flex flex-col gap-4">
      {/* One organization's log only holds organization and marketplace actions, so the filter is for the whole platform. */}
      {!organizationId && (
        <ToggleGroup type="single" variant="outline" size="sm" value={category} onValueChange={(v) => v && setCategory(v as Filter)} aria-label="Filter by category" className="flex-wrap self-start">
          <ToggleGroupItem value="all" className="px-3">
            All
          </ToggleGroupItem>
          {(Object.keys(CATEGORIES) as PlatformAuditCategory[]).map((c) => {
            const { label, icon: Icon } = CATEGORIES[c];
            return (
              <ToggleGroupItem key={c} value={c} className="px-3">
                <Icon aria-hidden />
                {label}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      )}
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={AUDIT_SAMPLE} id={organizationId ? "platform-org-audit" : "platform-audit"} label="Loading the audit log">
          {(data) =>
            data.data.length === 0 ? (
        <EmptyState
          icon={History}
          title="Nothing recorded yet"
          description={category === "all" ? "Sign-ins, suspensions, custom limits, deletions and admin changes are recorded here." : `No ${CATEGORIES[category].label.toLowerCase()} actions recorded.`}
        />
      ) : (
        <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          <AuditTable rows={data.data} showOrganization={!organizationId} />
          <TablePager {...pager} className="px-4 pb-3" />
        </Card>
            )
          }
        </Skullet>
      )}
    </div>
  );
}
