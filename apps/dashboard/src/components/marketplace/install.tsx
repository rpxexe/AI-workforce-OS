"use client";

// Phase 18: the permission review before installing, and before upgrading to a version that asks for more.
import {
  PROVIDER_TYPE_LABELS,
  type ConfigValues,
  type InstalledTemplate,
  type ListingDetail,
  type ProviderType,
  type ToolInfo,
  type ToolName,
} from "@workforce/shared";

type Errors = ReturnType<typeof installErrors>;
const NO_ERRORS: Errors = { config: {}, tools: {}, general: "" };

/** Each tool still unapproved, marked at its row. */
const unapproved = (tools: ToolName[], approvals: Partial<Record<ToolName, Approval>>): Errors => ({
  ...NO_ERRORS,
  tools: Object.fromEntries(tools.filter((t) => !approvals[t]?.approved).map((t) => [t, "Allow this tool, or do not continue."])),
  general: "Allow every tool listed under Permissions.",
});
import { CircleCheck, CircleDashed, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { approvedTools, ConfigInputs, installErrors, priceLabel, ToolApprovals, type Approval } from "@/components/marketplace/meta";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";

function DataAccess({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <>
      <Alert>
        <ShieldCheck aria-hidden />
        <AlertTitle>What the publisher gets</AlertTitle>
        <AlertDescription>
          Nothing from your organization. The employee is a copy you own: its conversations, customers, memory and settings stay with you, and the
          package contains no code. It can only use the tools you allow below, with the hosts and URLs you choose.
        </AlertDescription>
      </Alert>
      <Field orientation="horizontal">
        <Checkbox id="accept-terms" checked={checked} onCheckedChange={(on) => onChange(on === true)} />
        <FieldLabel htmlFor="accept-terms" className="font-normal">
          I reviewed the permissions and integrations this version asks for.
        </FieldLabel>
      </Field>
    </>
  );
}

export function InstallSheet({ listing, workspaceId, open, onOpenChange }: { listing: ListingDetail; workspaceId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const api = useApi();
  const router = useRouter();
  const { data: catalog } = useApiQuery<ToolInfo[]>(open ? `/workspaces/${workspaceId}/tools` : null);
  const v = listing.latest;
  const [name, setName] = useState(v.name);
  const [config, setConfig] = useState<ConfigValues>({});
  const [approvals, setApprovals] = useState<Partial<Record<ToolName, Approval>>>({});
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<Errors>(NO_ERRORS);
  const [saving, setSaving] = useState(false);
  const tools = approvedTools(v.requiredPermissions, approvals);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!tools) return setErrors(unapproved(v.requiredPermissions, approvals));
    setSaving(true);
    setErrors(NO_ERRORS);
    try {
      const install = await api<InstalledTemplate>(`/workspaces/${workspaceId}/marketplace/installs`, {
        method: "POST",
        body: { versionId: v.id, name, config, approvedTools: tools, acceptTerms: accepted },
        toast: false,
      });
      router.push(`/employees/${install.employeeId}`);
    } catch (err) {
      setErrors(installErrors(err, v.requiredPermissions));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle>Install {v.name}</SheetTitle>
          <SheetDescription>Version {v.version}. The new employee starts as a draft: test it, then publish it.</SheetDescription>
        </SheetHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6 px-4">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="install-name">Employee name</FieldLabel>
              <Input id="install-name" placeholder="Front desk assistant" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <ConfigInputs fields={v.configSchema} values={config} onChange={setConfig} errors={errors.config} />
          </FieldGroup>

          {v.requiredIntegrations.length > 0 && (
            <FieldSet>
              <FieldLegend variant="label">Integrations it needs</FieldLegend>
              <ItemGroup className="gap-2">
                {v.requiredIntegrations.map((t) => {
                  const connected = listing.connectedIntegrations.includes(t);
                  return (
                    <Item key={t} variant="outline" size="sm">
                      <ItemMedia variant="icon">
                        {connected ? <CircleCheck className="text-success" aria-hidden /> : <CircleDashed className="text-muted-foreground" aria-hidden />}
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>{PROVIDER_TYPE_LABELS[t as ProviderType]}</ItemTitle>
                        <ItemDescription>{connected ? "Connected" : "Uses the platform's provider, or connect your own in Settings"}</ItemDescription>
                      </ItemContent>
                    </Item>
                  );
                })}
              </ItemGroup>
            </FieldSet>
          )}

          <FieldSet>
            <FieldLegend variant="label">Permissions</FieldLegend>
            {v.requiredPermissions.length === 0 ? (
              <p className="text-sm text-muted-foreground">This version uses no tools.</p>
            ) : (
              <ToolApprovals tools={v.requiredPermissions} catalog={catalog} value={approvals} onChange={setApprovals} errors={errors.tools} />
            )}
          </FieldSet>

          <DataAccess checked={accepted} onChange={setAccepted} />
          {listing.pricing.model !== "free" && (
            <Alert>
              <AlertTitle>Paid from your wallet: {priceLabel(listing.pricing)}</AlertTitle>
              <AlertDescription>
                {listing.pricing.model === "monthly"
                  ? "Taken now and again each month. If the wallet cannot pay a month, the employee pauses until money is added."
                  : "Taken once, now. Later versions cost nothing more."}
              </AlertDescription>
            </Alert>
          )}
          {errors.general && (
            <Alert variant="destructive">
              <AlertDescription>{errors.general}</AlertDescription>
            </Alert>
          )}
          <SheetFooter className="px-0">
            <Button type="submit" disabled={saving || !accepted}>
              {saving && <Spinner />}
              {listing.pricing.model === "free" ? "Install" : `Install and pay ${priceLabel(listing.pricing)}`}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

export function UpgradeSheet({ install, workspaceId, onClose, onDone }: { install: InstalledTemplate | null; workspaceId: string; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const update = install?.update;
  const { data: catalog } = useApiQuery<ToolInfo[]>(update ? `/workspaces/${workspaceId}/tools` : null);
  const [config, setConfig] = useState<ConfigValues | null>(null);
  const [approvals, setApprovals] = useState<Partial<Record<ToolName, Approval>>>({});
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<Errors>(NO_ERRORS);
  const [saving, setSaving] = useState(false);
  const values = config ?? install?.config ?? {};

  const close = () => {
    setConfig(null);
    setApprovals({});
    setAccepted(false);
    setErrors(NO_ERRORS);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!install || !update) return;
    const tools = approvedTools(update.newPermissions, approvals);
    if (!tools) return setErrors(unapproved(update.newPermissions, approvals));
    setSaving(true);
    setErrors(NO_ERRORS);
    try {
      await api(`/workspaces/${workspaceId}/marketplace/installs/${install.id}/upgrade`, {
        method: "POST",
        body: { versionId: update.versionId, config: values, approvedTools: tools, acceptTerms: accepted },
        toast: { success: `Upgraded to ${update.version}`, description: `Saved as a draft version of ${install.employeeName}. Publish it from the employee page.` },
      });
      close();
      onDone();
    } catch (err) {
      setErrors(installErrors(err, update.newPermissions));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={!!update} onOpenChange={(o) => !o && close()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle>
            Upgrade {install?.employeeName} to {update?.version}
          </SheetTitle>
          <SheetDescription>
            From {install?.version}. Saves a new draft version of the employee; production keeps the published version until you publish. The
            package&apos;s texts replace the employee&apos;s; its name, hours and escalation stay.
          </SheetDescription>
        </SheetHeader>
        {update && (
          <form onSubmit={submit} noValidate className="flex flex-col gap-6 px-4">
            {update.changelog && (
              <FieldSet>
                <FieldLegend variant="label">What changed</FieldLegend>
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{update.changelog}</p>
              </FieldSet>
            )}
            {update.configSchema.length > 0 && (
              <FieldGroup>
                <ConfigInputs fields={update.configSchema} values={values} onChange={setConfig} errors={errors.config} />
              </FieldGroup>
            )}
            <FieldSet>
              <FieldLegend variant="label">New permissions</FieldLegend>
              {update.newPermissions.length === 0 ? (
                <p className="text-sm text-muted-foreground">None: it uses only the tools you already allowed.</p>
              ) : (
                <ToolApprovals tools={update.newPermissions} catalog={catalog} value={approvals} onChange={setApprovals} errors={errors.tools} />
              )}
            </FieldSet>
            <DataAccess checked={accepted} onChange={setAccepted} />
            {errors.general && (
              <Alert variant="destructive">
                <AlertDescription>{errors.general}</AlertDescription>
              </Alert>
            )}
            <SheetFooter className="px-0">
              <Button type="submit" disabled={saving || !accepted}>
                {saving && <Spinner />}
                Upgrade
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
