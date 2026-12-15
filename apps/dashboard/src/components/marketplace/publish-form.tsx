"use client";

// Phase 18: submitting a listing, or a new version of one. Everything here is data; the platform scans it and a
// reviewer approves it before anyone can install it.
import {
  AVATARS,
  LANGUAGES,
  MARKETPLACE_CATEGORIES,
  MARKETPLACE_INDUSTRIES,
  marketplaceVersionSchema,
  PROVIDER_TYPE_LABELS,
  PROVIDER_TYPES,
  TOOL_NAMES,
  type ConfigField,
  type EmployeeDetail,
  type EmployeeSummary,
  type MarketplaceManifest,
  type MarketplaceSettings,
  type MarketplaceVersionInput,
  type PublisherListing,
  type ToolName,
} from "@workforce/shared";
import { CircleAlert, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { AVATAR_ICONS, AVATAR_LABELS } from "@/components/employees/meta";
import { issuesOf } from "@/components/marketplace/meta";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

/** The form keeps lists typed one per line as raw text (so spaces and new lines survive typing); they are split on submit. */
type Form = Required<Omit<MarketplaceVersionInput, "template" | "configSchema" | "capabilities">> & {
  capabilities: string;
  template: Required<Omit<MarketplaceVersionInput["template"], "goals">> & { goals: string };
  configSchema: (Omit<ConfigField, "options"> & { options: string })[];
};

const blank = (): Form => ({
  name: "",
  description: "",
  category: "support",
  industry: "general",
  version: "1.0.0",
  changelog: "",
  capabilities: "",
  requiredIntegrations: ["llm"],
  requiredPermissions: [],
  configSchema: [],
  documentation: "",
  pricing: { model: "free", amount: 0, currency: "usd" },
  template: { role: "", description: "", personality: "", systemInstructions: "", goals: "", language: "en", avatar: "bot" },
});

/** The next patch version after `v`. */
const bump = (v: string) => v.replace(/(\d+)$/, (n) => String(Number(n) + 1));

// Only the manifest's own fields: the API refuses unknown ones (id, status, findings...).
const fromVersion = (version: PublisherListing["versions"][number]): Form => {
  const v = Object.fromEntries(Object.keys(blank()).map((k) => [k, version[k as keyof Form]])) as unknown as MarketplaceManifest;
  return {
    ...blank(),
    ...v,
    version: bump(v.version),
    changelog: "",
    capabilities: v.capabilities.join("\n"),
    configSchema: v.configSchema.map((f) => ({ ...f, options: f.options.join(", ") })),
    template: { ...blank().template, ...v.template, goals: v.template.goals.join("\n") },
  };
};

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

/** What the API gets from the form. */
const toBody = (form: Form): MarketplaceVersionInput => ({
  ...form,
  capabilities: lines(form.capabilities),
  configSchema: form.configSchema.map((f) => ({ ...f, options: f.type === "select" ? f.options.split(",").map((o) => o.trim()).filter(Boolean) : [] })),
  template: { ...form.template, goals: lines(form.template.goals) },
});

const LABELS: Record<string, string> = {
  name: "Name",
  description: "Short description",
  category: "Category",
  industry: "Industry",
  version: "Version",
  changelog: "What changed",
  capabilities: "Capabilities",
  documentation: "Documentation",
  pricing: "Pricing",
  requiredIntegrations: "Integrations",
  requiredPermissions: "Tools",
  configSchema: "Settings",
  "template.role": "Role",
  "template.description": "Employee description",
  "template.personality": "Personality",
  "template.systemInstructions": "Instructions",
  "template.goals": "Goals",
  "template.language": "Language",
  "template.avatar": "Avatar",
};
const FIELD_LABELS: Record<string, string> = { key: "Key", label: "Label", type: "Type", options: "Choices", help: "Help" };

/** "template.goals.2" -> "Goals, line 3"; "configSchema.0.key" -> "Setting 1, Key". */
function labelOf(path: string) {
  const setting = /^configSchema\.(\d+)\.?(\w*)/.exec(path);
  if (setting) return `Setting ${Number(setting[1]) + 1}${setting[2] ? `, ${FIELD_LABELS[setting[2]] ?? setting[2]}` : ""}`;
  const listItem = /^(capabilities|template\.goals)\.(\d+)/.exec(path);
  if (listItem) return `${LABELS[listItem[1]!]}, line ${Number(listItem[2]) + 1}`;
  const key = Object.keys(LABELS).filter((k) => path === k || path.startsWith(`${k}.`)).sort((a, b) => b.length - a.length)[0];
  return key ? LABELS[key] : path || "Form";
}

const TOOL_HINTS: Record<ToolName, string> = {
  calendar_book_meeting: "The AI books meetings in the built-in calendar.",
  send_email: "The AI sends an email to any address it chooses during a conversation.",
  http_request: "The AI calls web APIs on hosts the installer allows.",
  send_webhook: "The AI posts data to a URL the installer sets.",
  run_workflow: "The AI starts workflows the installer chooses.",
  calendar_check_availability: "The AI checks free meeting slots in the built-in calendar.",
  calendar_reschedule: "The AI moves a meeting it booked.",
  calendar_cancel: "The AI cancels a meeting it booked.",
  lookup_customer: "The AI looks up the customer it is talking to.",
  update_customer: "The AI updates the customer's details.",
  create_note: "The AI adds a note to the customer's record.",
  create_task: "The AI creates a follow-up task for your team.",
  capture_lead: "The AI records lead details and can send them to a URL the installer sets.",
  send_sms: "The AI sends an SMS from a number the installer chooses.",
  send_whatsapp: "The AI sends a WhatsApp message to the customer.",
  schedule_callback: "The AI schedules a call back to the customer.",
  end_call: "The AI ends the phone call.",
  send_dtmf: "The AI presses keys in automated phone menus.",
  sheets_lookup: "The AI reads a row from a Google Sheet the installer links.",
  web_search: "The AI searches the web with the installer's own Tavily key.",
};

function Toggles<T extends string>({ all, labels, hint, value, onChange }: { all: readonly T[]; labels: (t: T) => string; hint?: (t: T) => string; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {all.map((t) => (
        <Field key={t} orientation="horizontal">
          <Switch id={`toggle-${t}`} checked={value.includes(t)} onCheckedChange={(on) => onChange(on ? [...value, t] : value.filter((x) => x !== t))} />
          <FieldLabel htmlFor={`toggle-${t}`} className="flex flex-col items-start gap-0.5 font-normal">
            {labels(t)}
            {hint && <span className="text-xs text-muted-foreground">{hint(t)}</span>}
          </FieldLabel>
        </Field>
      ))}
    </div>
  );
}

function Choice<T extends string>({ id, value, labels, onChange, invalid }: { id: string; value: T; labels: Record<T, string>; onChange: (v: T) => void; invalid?: boolean }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(labels) as T[]).map((k) => (
          <SelectItem key={k} value={k}>
            {labels[k]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>{children}</FieldGroup>
      </CardContent>
    </Card>
  );
}

type Issue = { path: string; message: string };

/** `listing` given: a new version of it, prefilled from its latest version. */
export function PublishForm({ workspaceId, listing }: { workspaceId: string; listing?: PublisherListing }) {
  const api = useApi();
  const router = useRouter();
  const { data: settings } = useApiQuery<MarketplaceSettings>("/marketplace/settings");
  const { data: employees } = useApiQuery<EmployeeSummary[]>(listing ? null : `/workspaces/${workspaceId}/employees`);
  const [form, setForm] = useState<Form>(() => (listing?.versions[0] ? fromVersion(listing.versions[0]) : blank()));
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setTemplate = (patch: Partial<Form["template"]>) => setForm((f) => ({ ...f, template: { ...f.template, ...patch } }));
  const setField = (i: number, patch: Partial<Form["configSchema"][number]>) =>
    setForm((f) => ({ ...f, configSchema: f.configSchema.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));

  /** The first problem with this field or anything inside it (a list's lines, a setting's parts). */
  const fe = (path: string) => issues.find((i) => i.path === path || i.path.startsWith(`${path}.`))?.message;
  const errorOf = (path: string) => {
    const message = fe(path);
    const line = issues.find((i) => i.path.startsWith(`${path}.`) && /^\d+$/.test(i.path.slice(path.length + 1)));
    return message && line ? `Line ${Number(line.path.slice(path.length + 1)) + 1}: ${message}` : message;
  };

  /** Copies an existing employee's latest texts into the template (nothing else of the employee is shared). */
  const startFrom = async (id: string) => {
    const e = await api<EmployeeDetail>(`/workspaces/${workspaceId}/employees/${id}`);
    const v = e.versions[0]!;
    set({ name: form.name || v.name, description: form.description || v.description });
    setTemplate({ role: v.role, description: v.description, personality: v.personality, systemInstructions: v.systemInstructions, goals: v.goals.join("\n"), language: v.language, avatar: v.avatar });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    const body = toBody(form);
    // The same checks the API runs, so every problem shows at its field at once.
    const parsed = marketplaceVersionSchema.safeParse(body);
    if (!parsed.success) return setIssues(parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
    setIssues([]);
    setSaving(true);
    try {
      await api(listing ? `/marketplace/publisher/listings/${listing.id}/versions` : "/marketplace/publisher/listings", {
        method: "POST",
        body,
        toast: "Submitted for review",
      });
      router.push("/marketplace?tab=publishing");
    } catch (err) {
      const found = issuesOf(err);
      setIssues(found);
      if (!found.length) setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      {!listing && employees && employees.length > 0 && (
        <Section title="Start from an employee" description="Copies its role, personality, instructions and goals. Nothing else (conversations, customers, tools) is included.">
          <Field>
            <FieldLabel htmlFor="start-from">Employee</FieldLabel>
            <Select onValueChange={startFrom}>
              <SelectTrigger id="start-from" className="w-full">
                <SelectValue placeholder="Choose an employee" />
              </SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </Section>
      )}

      <Section title="Listing" description="What people see in the catalog.">
        <Field data-invalid={!!fe("name")}>
          <FieldLabel htmlFor="p-name">Name</FieldLabel>
          <Input id="p-name" aria-invalid={!!fe("name")} placeholder="Dental clinic receptionist" value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
          <FieldError>{fe("name")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("description")}>
          <FieldLabel htmlFor="p-description">Short description</FieldLabel>
          <Textarea
            id="p-description"
            aria-invalid={!!fe("description")}
            placeholder="Answers patient questions, books appointments and sends reminders for dental clinics."
            value={form.description}
            maxLength={500}
            onChange={(e) => set({ description: e.target.value })}
          />
          <FieldError>{fe("description")}</FieldError>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="p-category">Category</FieldLabel>
            <Choice id="p-category" value={form.category} labels={MARKETPLACE_CATEGORIES} onChange={(category) => set({ category })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-industry">Industry</FieldLabel>
            <Choice id="p-industry" value={form.industry} labels={MARKETPLACE_INDUSTRIES} onChange={(industry) => set({ industry })} />
          </Field>
          <Field data-invalid={!!fe("version")}>
            <FieldLabel htmlFor="p-version">Version</FieldLabel>
            <Input id="p-version" aria-invalid={!!fe("version")} placeholder="1.0.0" value={form.version} onChange={(e) => set({ version: e.target.value })} />
            <FieldError>{fe("version")}</FieldError>
          </Field>
        </div>
        <Field data-invalid={!!fe("changelog")}>
          <FieldLabel htmlFor="p-changelog">What changed</FieldLabel>
          <Textarea
            id="p-changelog"
            aria-invalid={!!fe("changelog")}
            placeholder={listing ? "Added appointment reminders. Clearer answers about insurance." : "First release."}
            value={form.changelog}
            onChange={(e) => set({ changelog: e.target.value })}
          />
          <FieldError>{fe("changelog")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("capabilities")}>
          <FieldLabel htmlFor="p-capabilities">Capabilities</FieldLabel>
          <Textarea
            id="p-capabilities"
            aria-invalid={!!fe("capabilities")}
            placeholder={"Answers questions about services and prices\nBooks and moves appointments\nHands urgent cases to the front desk"}
            value={form.capabilities}
            onChange={(e) => set({ capabilities: e.target.value })}
          />
          <FieldDescription>One per line.</FieldDescription>
          <FieldError>{errorOf("capabilities")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("documentation")}>
          <FieldLabel htmlFor="p-docs">Documentation</FieldLabel>
          <Textarea
            id="p-docs"
            aria-invalid={!!fe("documentation")}
            className="min-h-40 font-mono text-xs"
            placeholder={"## Setup\n1. Enter your clinic name and opening hours.\n2. Allow the calendar tool.\n\n## What it does not do\nIt never gives medical advice."}
            value={form.documentation}
            onChange={(e) => set({ documentation: e.target.value })}
          />
          <FieldDescription>Markdown: setup steps, what it does and does not do.</FieldDescription>
          <FieldError>{fe("documentation")}</FieldError>
        </Field>
        {settings?.monetization && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="p-price-model">Pricing</FieldLabel>
              <Choice
                id="p-price-model"
                value={form.pricing.model}
                labels={{ free: "Free", one_time: "One-time", monthly: "Monthly" }}
                onChange={(model) => set({ pricing: { ...form.pricing, model, amount: model === "free" ? 0 : form.pricing.amount } })}
              />
            </Field>
            <Field data-invalid={!!fe("pricing")}>
              <FieldLabel htmlFor="p-price-amount">Amount (cents)</FieldLabel>
              <Input
                id="p-price-amount"
                type="number"
                min={0}
                placeholder="4900"
                aria-invalid={!!fe("pricing")}
                disabled={form.pricing.model === "free"}
                value={form.pricing.amount}
                onChange={(e) => set({ pricing: { ...form.pricing, amount: Number(e.target.value) } })}
              />
              <FieldError>{fe("pricing")}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="p-price-currency">Currency</FieldLabel>
              <Choice id="p-price-currency" value={form.pricing.currency} labels={{ usd: "USD", eur: "EUR", gbp: "GBP", inr: "INR" }} onChange={(currency) => set({ pricing: { ...form.pricing, currency } })} />
            </Field>
          </div>
        )}
      </Section>

      <Section title="Requirements" description="Integrations are information for installers; tools are actions the AI may take, and each one needs the installer's approval.">
        <Field data-invalid={!!fe("requiredIntegrations")}>
          <FieldLabel>Integrations</FieldLabel>
          <FieldDescription>
            Services the employee runs on (a model, speech, a phone line, an email provider). They grant nothing: installers see whether they have them connected.
          </FieldDescription>
          <Toggles all={PROVIDER_TYPES} labels={(t) => PROVIDER_TYPE_LABELS[t]} value={form.requiredIntegrations} onChange={(requiredIntegrations) => set({ requiredIntegrations })} />
          <FieldError>{fe("requiredIntegrations")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("requiredPermissions")}>
          <FieldLabel>Tools</FieldLabel>
          <FieldDescription>
            Turn one on only if the AI must do it by itself mid-conversation. Replying on the email channel needs the Email integration, not the send_email tool.
            Installers approve each tool and choose the hosts and URLs network tools may reach.
          </FieldDescription>
          <Toggles all={TOOL_NAMES} labels={(t) => t} hint={(t) => TOOL_HINTS[t]} value={form.requiredPermissions} onChange={(requiredPermissions) => set({ requiredPermissions })} />
          <FieldError>{fe("requiredPermissions")}</FieldError>
        </Field>
      </Section>

      <Section title="Settings" description="What installers fill in. Use {{key}} in the template texts to insert a value, for example {{clinic_name}}.">
        {form.configSchema.map((f, i) => (
          <Item key={i} variant="outline" className="items-start">
            <ItemContent className="grid gap-3 sm:grid-cols-2">
              <Field data-invalid={!!fe(`configSchema.${i}.key`)}>
                <FieldLabel htmlFor={`f-key-${i}`}>Key</FieldLabel>
                <Input id={`f-key-${i}`} aria-invalid={!!fe(`configSchema.${i}.key`)} className="font-mono" placeholder="clinic_name" value={f.key} onChange={(e) => setField(i, { key: e.target.value })} />
                <FieldError>{fe(`configSchema.${i}.key`)}</FieldError>
              </Field>
              <Field data-invalid={!!fe(`configSchema.${i}.label`)}>
                <FieldLabel htmlFor={`f-label-${i}`}>Label</FieldLabel>
                <Input id={`f-label-${i}`} aria-invalid={!!fe(`configSchema.${i}.label`)} placeholder="Clinic name" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} />
                <FieldError>{fe(`configSchema.${i}.label`)}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor={`f-type-${i}`}>Type</FieldLabel>
                <Choice id={`f-type-${i}`} value={f.type} labels={{ text: "Text", number: "Number", boolean: "Yes / no", select: "Choice" }} onChange={(type) => setField(i, { type })} />
              </Field>
              {f.type === "select" && (
                <Field data-invalid={!!fe(`configSchema.${i}.options`)}>
                  <FieldLabel htmlFor={`f-options-${i}`}>Choices</FieldLabel>
                  <Input id={`f-options-${i}`} aria-invalid={!!fe(`configSchema.${i}.options`)} placeholder="Small, Medium, Large" value={f.options} onChange={(e) => setField(i, { options: e.target.value })} />
                  <FieldError>{fe(`configSchema.${i}.options`)}</FieldError>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor={`f-help-${i}`}>Help</FieldLabel>
                <Input id={`f-help-${i}`} placeholder="As patients know it, e.g. Smile Dental" value={f.help} onChange={(e) => setField(i, { help: e.target.value })} />
              </Field>
              <Field orientation="horizontal">
                <Switch id={`f-required-${i}`} checked={f.required} onCheckedChange={(required) => setField(i, { required })} />
                <FieldLabel htmlFor={`f-required-${i}`} className="font-normal">
                  Required
                </FieldLabel>
              </Field>
            </ItemContent>
            <ItemActions>
              <Button variant="destructive-soft" type="button" size="icon" aria-label="Remove setting" onClick={() => set({ configSchema: form.configSchema.filter((_, j) => j !== i) })}>
                <Trash2 />
              </Button>
            </ItemActions>
          </Item>
        ))}
        {fe("configSchema") && !issues.some((x) => /^configSchema\.\d/.test(x.path)) && <FieldError>{fe("configSchema")}</FieldError>}
        <div>
          <Button type="button" variant="outline" onClick={() => set({ configSchema: [...form.configSchema, { key: "", label: "", type: "text", required: false, help: "", options: "" }] })}>
            <Plus />
            Add a setting
          </Button>
        </div>
      </Section>

      <Section title="Employee template" description="Becomes the installed employee's first version. Working hours, escalation and tools stay the installer's.">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field data-invalid={!!fe("template.role")}>
            <FieldLabel htmlFor="t-role">Role</FieldLabel>
            <Input id="t-role" aria-invalid={!!fe("template.role")} placeholder="Receptionist" value={form.template.role} maxLength={80} onChange={(e) => setTemplate({ role: e.target.value })} />
            <FieldError>{fe("template.role")}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="t-language">Language</FieldLabel>
            <Choice id="t-language" value={form.template.language} labels={LANGUAGES} onChange={(language) => setTemplate({ language })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="t-avatar">Avatar</FieldLabel>
            <Select value={form.template.avatar} onValueChange={(avatar) => setTemplate({ avatar: avatar as (typeof AVATARS)[number] })}>
              <SelectTrigger id="t-avatar" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AVATARS.map((a) => {
                  const Icon = AVATAR_ICONS[a];
                  return (
                    <SelectItem key={a} value={a}>
                      <Icon aria-hidden />
                      {AVATAR_LABELS[a]}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Field data-invalid={!!fe("template.description")}>
          <FieldLabel htmlFor="t-description">Description</FieldLabel>
          <Input
            id="t-description"
            aria-invalid={!!fe("template.description")}
            placeholder="Front desk assistant for {{clinic_name}}"
            value={form.template.description}
            onChange={(e) => setTemplate({ description: e.target.value })}
          />
          <FieldError>{fe("template.description")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("template.personality")}>
          <FieldLabel htmlFor="t-personality">Personality</FieldLabel>
          <Textarea
            id="t-personality"
            aria-invalid={!!fe("template.personality")}
            placeholder="Warm, calm and brief. Uses plain words, never medical jargon."
            value={form.template.personality}
            onChange={(e) => setTemplate({ personality: e.target.value })}
          />
          <FieldError>{fe("template.personality")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("template.systemInstructions")}>
          <FieldLabel htmlFor="t-instructions">Instructions</FieldLabel>
          <Textarea
            id="t-instructions"
            aria-invalid={!!fe("template.systemInstructions")}
            className="min-h-40"
            placeholder={"You are the receptionist of {{clinic_name}}.\nAnswer questions about services, prices and opening hours.\nBook appointments with the calendar tool.\nIf a patient describes pain or bleeding, hand the conversation to the front desk."}
            value={form.template.systemInstructions}
            onChange={(e) => setTemplate({ systemInstructions: e.target.value })}
          />
          <FieldError>{fe("template.systemInstructions")}</FieldError>
        </Field>
        <Field data-invalid={!!fe("template.goals")}>
          <FieldLabel htmlFor="t-goals">Goals</FieldLabel>
          <Textarea
            id="t-goals"
            aria-invalid={!!fe("template.goals")}
            placeholder={"Book an appointment for every patient who asks\nAnswer within two messages"}
            value={form.template.goals}
            onChange={(e) => setTemplate({ goals: e.target.value })}
          />
          <FieldDescription>One per line.</FieldDescription>
          <FieldError>{errorOf("template.goals")}</FieldError>
        </Field>
      </Section>

      {issues.length > 0 && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertTitle>Fix {issues.length === 1 ? "this field" : `these ${issues.length} fields`}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {issues.map((i, n) => (
                <li key={n}>
                  <span className="font-medium">{labelOf(i.path)}</span>: {i.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={saving}>
          {saving && <Spinner />}
          Submit for review
        </Button>
      </div>
    </form>
  );
}
