"use client";

import { AuditLog } from "@/components/platform/audit-table";
import { PageHeader } from "@/components/states";

export default function PlatformAuditPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit log" description="What platform admins did: sign-ins, suspensions, limits, deletions and admin changes." />
      <AuditLog />
    </div>
  );
}
