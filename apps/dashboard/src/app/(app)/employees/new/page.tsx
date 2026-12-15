"use client";

import { defaultEmployeeConfig, templateByKey, templateDraft, type EmployeeConfig, type EmployeeDetail, type GeneratedEmployee } from "@workforce/shared";
import { ChevronDown, LayoutTemplate } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DescribeEmployee } from "@/components/employees/describe-employee";
import { EmployeeForm } from "@/components/employees/employee-form";
import { TemplateGallery } from "@/components/employees/template-gallery";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ErrorState, PageHeader } from "@/components/states";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useApi } from "@/lib/api";
import { useDescribeSettings } from "@/lib/describe-settings";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

export default function NewEmployeePage() {
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense>
      <NewEmployee />
    </Suspense>
  );
}

const NewEmployee = withWorkspace(function NewEmployee({ workspace }) {
  const isAdmin = useIsAdmin();
  const api = useApi();
  const router = useRouter();
  // Start in the viewer's own time zone; they can change it.
  const [empty] = useState(() => defaultEmployeeConfig(Intl.DateTimeFormat().resolvedOptions().timeZone));
  // A generated draft fills the form; its tools and knowledge are applied after the employee is created.
  const [draft, setDraft] = useState<GeneratedEmployee | null>(null);
  // A new draft that would replace edits made in the form, waiting for the admin to confirm.
  const [pending, setPending] = useState<GeneratedEmployee | null>(null);
  const [edited, setEdited] = useState(false);
  // Next.js keeps this page mounted while hidden; a new key gives the next visit an empty form (and a draft a fresh one).
  const [formKey, setFormKey] = useState(0);
  // Bumped only after a create, so a draft arriving does not wipe the description and its questions.
  const [visit, setVisit] = useState(0);
  // The form as the admin has it now (null: as the draft or the empty form filled it).
  const latest = useRef<EmployeeConfig | null>(null);
  // A description typed on the home page: drafted on arrival, then dropped from the URL so a reload does not draft again.
  // Each one counts as a new hand-off (the page stays mounted while hidden), which gives the describe card a fresh start.
  const param = useSearchParams().get("describe");
  const [lastParam, setLastParam] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<{ text: string; n: number } | null>(null);
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setHandoff((h) => ({ text: param, n: (h?.n ?? 0) + 1 }));
  }
  // A template chosen on a gallery: put in the form once (asking first if the form was edited), then dropped from the URL.
  const templateKey = useSearchParams().get("template");
  const [lastTemplate, setLastTemplate] = useState<string | null>(null);
  const [templateHandoff, setTemplateHandoff] = useState<GeneratedEmployee | null>(null);
  if (templateKey !== lastTemplate) {
    setLastTemplate(templateKey);
    const t = templateKey ? templateByKey(templateKey) : undefined;
    if (t) setTemplateHandoff(templateDraft(t, Intl.DateTimeFormat().resolvedOptions().timeZone));
  }
  useEffect(() => {
    if (param || templateKey) router.replace("/employees/new", { scroll: false });
  }, [param, templateKey, router]);

  const [settings] = useDescribeSettings();

  /** Creates the employee from `config`, then adds the draft's tools and knowledge, and opens it. */
  const create = async (config: EmployeeConfig, from: GeneratedEmployee | null = draft) => {
    const base = `/workspaces/${workspace.id}/employees`;
    const created = await api<EmployeeDetail>(base, { method: "POST", body: config, toast: `${config.name} created` });
    // The employee exists now; a failed follow-up says what was not added, and the admin adds it on the employee page.
    const missed: string[] = [];
    if (from?.tools.length)
      await api(`${base}/${created.id}/tools`, { method: "PUT", body: { tools: from.tools }, toast: false }).catch(() => missed.push("tools"));
    if (from?.knowledgeSourceIds.length)
      await api(`${base}/${created.id}/knowledge`, { method: "PUT", body: { sourceIds: from.knowledgeSourceIds }, toast: false }).catch(() => missed.push("knowledge"));
    if (missed.length > 0)
      toast.error(`${config.name} was created, but its suggested ${missed.join(" and ")} could not be added`, {
        description: "Add them on the employee's page.",
      });
    setDraft(null);
    setEdited(false);
    setFormKey((k) => k + 1);
    setVisit((v) => v + 1);
    setHandoff(null);
    router.push(`/employees/${created.id}`);
  };

  /** Auto-approve: the draft goes into the form and is created at once; if the API refuses it, the form shows why. */
  const autoCreate = (d: GeneratedEmployee) => {
    apply(d);
    void create(d.config, d).catch(() => {});
  };

  if (!isAdmin) return <ErrorState message="Only organization admins can create AI employees." />;

  if (templateHandoff) {
    setTemplateHandoff(null);
    if (edited) setPending(templateHandoff);
    else {
      latest.current = null;
      setDraft(templateHandoff);
      setFormKey((k) => k + 1);
    }
  }

  const apply = (d: GeneratedEmployee) => {
    latest.current = null;
    setDraft(d);
    setEdited(false);
    setFormKey((k) => k + 1);
  };
  /** An update: only the fields the answers changed replace what is in the form; the admin's other edits stay. */
  const update = (d: GeneratedEmployee) => {
    const form = latest.current ?? draft?.config ?? empty;
    const keys = (d.changed ?? []).filter((k): k is keyof EmployeeConfig => k in form);
    const config = { ...form, ...Object.fromEntries(keys.map((k) => [k, d.config[k]])) } as EmployeeConfig;
    latest.current = config;
    setDraft({ ...d, config });
    // Only remount the form when something in it changed, so focus and scroll stay otherwise.
    if (keys.length > 0) setFormKey((k) => k + 1);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="New employee" description="It starts as a draft. Nothing goes live until you publish it." />
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="outline" className="group w-fit">
            <LayoutTemplate aria-hidden />
            Start from a template
            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-4">
          <TemplateGallery workspaceId={workspace.id} />
        </CollapsibleContent>
      </Collapsible>
      <DescribeEmployee
        key={`describe-${visit}-${handoff?.n ?? 0}`}
        workspaceId={workspace.id}
        initialDescription={handoff?.text}
        draft={draft}
        currentConfig={() => latest.current ?? draft?.config ?? empty}
        onDraft={(d) => (d.changed ? update(d) : settings.approval === "auto" ? autoCreate(d) : edited ? setPending(d) : apply(d))}
        onChange={setDraft}
      />
      <EmployeeForm
        key={`form-${formKey}`}
        initial={draft?.config ?? empty}
        onEdit={(form) => {
          latest.current = form;
          setEdited(true);
        }}
        submitLabel="Create employee"
        cancelHref="/employees"
        onSubmit={(config) => create(config)}
      />
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your edits?</AlertDialogTitle>
            <AlertDialogDescription>The new draft replaces the changes you made in the form below.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my edits</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pending) apply(pending);
                setPending(null);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});
