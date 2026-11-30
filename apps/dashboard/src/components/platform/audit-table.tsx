"use client";

import type { PlatformAuditEntry } from "@workforce/shared";
import { RelativeTime } from "@/components/customers/meta";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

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
  admin_enabled: "Enabled an admin",
  suspend: "Suspended",
  reinstate: "Reinstated",
  set_limits: "Changed limits",
  delete_requested: "Deletion requested",
  deleted: "Deleted",
  viewed_detail: "Viewed",
};

/** What a platform admin did; the detail is metadata (a reason, limit values), never customer content. */
export function AuditTable({ rows, showOrganization = false }: { rows: PlatformAuditEntry[]; showOrganization?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Action</TableHead>
          {showOrganization && <TableHead>Organization</TableHead>}
          <TableHead className="hidden md:table-cell">By</TableHead>
          <TableHead className="hidden lg:table-cell">Detail</TableHead>
          <TableHead className="text-right">When</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell className="font-medium">{ACTIONS[r.action] ?? r.action}</TableCell>
            {showOrganization && (
              <TableCell className="max-w-56">
                {r.organizationId ? (
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{r.organizationName}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{r.organizationId}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">Platform</span>
                )}
              </TableCell>
            )}
            <TableCell className="hidden max-w-48 truncate text-muted-foreground md:table-cell">{r.actorEmail ?? r.actorId}</TableCell>
            <TableCell className="hidden max-w-72 truncate text-muted-foreground lg:table-cell">{describe(r)}</TableCell>
            <TableCell className="text-right text-muted-foreground">
              <RelativeTime iso={r.createdAt} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function describe(r: PlatformAuditEntry) {
  const d = r.detail ?? {};
  if (r.action === "organization.suspend") return String(d.reason ?? "");
  if (r.action === "organization.limits") {
    const after = Object.entries((d.after ?? {}) as Record<string, number>);
    return after.length ? after.map(([k, v]) => `${k} ${v}`).join(", ") : "Back to the plan's limits";
  }
  if (r.action === "organization.deleted") return "Rows removed after Clerk's deletion";
  if (r.action.startsWith("admin.")) return String(d.admin ?? "");
  return "";
}
