"use client";

import { defaultEmployeeConfig, type EmployeeDetail, type GeneratedEmployee } from "@workforce/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DescribeEmployee } from "@/components/employees/describe-employee";
import { EmployeeForm } from "@/components/employees/employee-form";
import { ErrorState, PageHeader } from "@/components/states";
import { useApi } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

export default withWorkspace(function NewEmployeePage({ workspace }) {
  const isAdmin = useIsAdmin();
  const api = useApi();
  const router = useRouter();
  // Start in the viewer's own time zone; they can change it.
  const [empty] = useState(() => defaultEmployeeConfig(Intl.DateTimeFormat().resolvedOptions().timeZone));
  // A generated draft fills the form; its tools and knowledge are applied after the employee is created.
  const [draft, setDraft] = useState<GeneratedEmployee | null>(null);
  // Next.js keeps this page mounted while hidden; a new key gives the next visit an empty form (and a draft a fresh one).
  const [formKey, setFormKey] = useState(0);
  // Bumped only after a create, so a draft arriving does not wipe the description and its questions.
  const [visit, setVisit] = useState(0);

  if (!isAdmin) return <ErrorState message="Only organization admins can create AI employees." />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="New employee" description="It starts as a draft. Nothing goes live until you publish it." />
      <DescribeEmployee
        key={visit}
        workspaceId={workspace.id}
        onDraft={(d) => {
          setDraft(d);
          setFormKey((k) => k + 1);
        }}
      />
      <EmployeeForm
        key={formKey}
        initial={draft?.config ?? empty}
        submitLabel="Create employee"
        cancelHref="/employees"
        onSubmit={async (config) => {
          const base = `/workspaces/${workspace.id}/employees`;
          const created = await api<EmployeeDetail>(base, { method: "POST", body: config, toast: `${config.name} created` });
          // The employee exists now; a failed follow-up shows its own error toast and the admin fixes it on the employee page.
          if (draft?.tools.length) await api(`${base}/${created.id}/tools`, { method: "PUT", body: { tools: draft.tools } }).catch(() => undefined);
          if (draft?.knowledgeSourceIds.length)
            await api(`${base}/${created.id}/knowledge`, { method: "PUT", body: { sourceIds: draft.knowledgeSourceIds } }).catch(() => undefined);
          setDraft(null);
          setFormKey((k) => k + 1);
          setVisit((v) => v + 1);
          router.push(`/employees/${created.id}`);
        }}
      />
    </div>
  );
});
