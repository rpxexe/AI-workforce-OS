"use client";

import { useAuth } from "@/lib/auth-client";
import { defaultEmployeeConfig, type EmployeeDetail, type Workspace } from "@workforce/shared";
import {
  Archive,
  ArrowLeft,
  Copy,
  Ellipsis,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Rocket,
  Tags,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { ChannelLog } from "@/components/employees/channel-log";
import { EmployeeChannels } from "@/components/employees/employee-channels";
import { EmployeeCode } from "@/components/employees/employee-code";
import { EmployeeDemoLinks } from "@/components/employees/employee-demo-links";
import { EmployeeDestinations } from "@/components/employees/employee-destinations";
import { TagsDialog } from "@/components/employees/tags-dialog";
import { TestCall } from "@/components/employees/test-call";
import { EmployeeKnowledge } from "@/components/employees/employee-knowledge";
import { EmployeePhone } from "@/components/employees/employee-phone";
import { EmployeeReleases } from "@/components/employees/employee-releases";
import { EmployeeTools } from "@/components/employees/employee-tools";
import { EmployeeOverview } from "@/components/employees/employee-overview";
import { EmployeeSetup } from "@/components/employees/employee-setup";
import { EmployeeSimulations } from "@/components/employees/employee-simulations";
import { PublishCheck, type SimulationFailure } from "@/components/employees/publish-check";
import { EMPLOYEE_TABS, resolveTab } from "@/components/employees/helpers.ts";
import { EmployeeAvatar, StatusBadge, formatDate } from "@/components/employees/meta";
import { ProviderOverridesForm } from "@/components/providers/provider-overrides";
import { ErrorState } from "@/components/states";
import { Skeleton as Skullet } from "skullet/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: EmployeeDetail = {
  id: "sample",
  status: "ACTIVE",
  tags: [],
  publishedVersion: 4,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  versions: [4, 3, 2, 1].map((number) => ({
    ...defaultEmployeeConfig("Asia/Kolkata"),
    name: "Sample employee",
    role: "Customer support agent",
    description: "Answers customer questions about orders, deliveries and returns.",
    personality: "Warm, patient and concise. Explains next steps clearly and never promises what it cannot do.",
    systemInstructions:
      "You help customers of an online store with their orders.\nAsk for the order number before checking its status.\nOffer a person when the customer is unhappy.",
    goals: ["Answer in the first reply", "Collect the order number", "Hand off when the customer asks for a person"],
    number,
    createdBy: "sample-user",
    createdAt: "2026-01-01T00:00:00.000Z",
  })),
};

function Section({
  title,
  description,
  className,
  tour,
  children,
}: {
  title: string;
  description?: string;
  className?: string;
  /** A guided tour's target. */
  tour?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className} data-tour={tour}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export default withWorkspace(function EmployeePage({ workspace }) {
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense>
      <EmployeeView workspace={workspace} />
    </Suspense>
  );
});

function EmployeeView({ workspace }: { workspace: Workspace }) {
  const { id } = useParams<{ id: string }>();
  const isAdmin = useIsAdmin();
  const { userId } = useAuth();
  const api = useApi();
  const router = useRouter();
  const tab = resolveTab(useSearchParams().get("tab"));
  const path = `/workspaces/${workspace.id}/employees/${id}`;

  const { data, error, reload, setData } = useApiQuery<EmployeeDetail>(path);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [editingTags, setEditingTags] = useState(false);

  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  const view = (data: EmployeeDetail) => {
    const latest = data.versions[0];
    if (!latest) return null;
    // Sections below fetch their own data: they mount only for the real employee, never the sample.
    const real = data !== SAMPLE;

    const live = data.publishedVersion;
    const archived = data.status === "ARCHIVED";
    const hasUnpublishedChanges = live !== latest.number;

    /** Runs an action that returns the updated employee, and shows the result. */
    const run = async (action: () => Promise<EmployeeDetail | void>) => {
      try {
        const updated = await action();
        if (updated) setData(updated);
      } catch {
        // The toast in useApi shows why it failed.
      }
    };
    const statusDone = { ACTIVE: "resumed", PAUSED: archived ? "restored" : "paused", ARCHIVED: "archived" };
    const setStatus = (status: "ACTIVE" | "PAUSED" | "ARCHIVED") =>
      run(() =>
        api<EmployeeDetail>(`${path}/status`, { method: "PATCH", body: { status }, toast: `${latest.name} ${statusDone[status]}` }),
      );
    const publish = (version: number) =>
      setConfirm({
        title: `Publish version ${version}?`,
        description:
          live === null
            ? "This employee goes live with this configuration."
            : `Customers will be served version ${version} instead of version ${live}. You can publish another version at any time.`,
        confirmLabel: "Publish",
        body: real && <PublishCheck workspaceId={workspace.id} employeeId={id} version={version} onAskAvo={askAvoToFix} />,
        onConfirm: () => run(() => api<EmployeeDetail>(`${path}/publish`, { method: "POST", body: { version }, toast: `Version ${version} published` })),
      });
    /** Opens the editor with Avo asked to fix the failed simulation (the editor holds the form Avo fills). */
    const askAvoToFix = (f: SimulationFailure) => {
      setConfirm(null);
      router.push(`/employees/${id}/edit?fix=${encodeURIComponent(`${f.caseId}:${f.conversationId}`)}&case=${encodeURIComponent(f.name)}`);
    };
    const duplicate = () =>
      run(async () => {
        const copy = await api<EmployeeDetail>(`${path}/duplicate`, { method: "POST", toast: `${latest.name} duplicated` });
        router.push(`/employees/${copy.id}`);
      });

    return (
      // data-published: live and up to date; the guided tour's Publish step waits for it.
      <div className="flex flex-col gap-6" data-published={live !== null && !hasUnpublishedChanges ? "true" : undefined}>
        <div className="flex flex-col gap-4">
          <Link href="/employees" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            Employees
          </Link>

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <EmployeeAvatar avatar={latest.avatar} className="size-14 rounded-xl" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="truncate text-xl font-semibold tracking-tight">{latest.name}</h1>
                  <StatusBadge status={data.status} />
                  {/* Which version customers get, and whether saved changes are waiting to go live. */}
                  {live !== null && <Badge variant="outline">Live v{live}</Badge>}
                  {hasUnpublishedChanges && <Badge variant="secondary">Unpublished v{latest.number}</Badge>}
                </div>
                <p className="truncate text-sm text-muted-foreground">{latest.role}</p>
                {data.tags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {data.tags.map((t) => (
                      <Badge key={t} variant="secondary">
                        {t}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {!isAdmin && !archived && real && <TestCall workspaceId={workspace.id} employeeId={id} />}
            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                {!archived && real && <TestCall workspaceId={workspace.id} employeeId={id} />}
                {!archived && (
                  <Button variant="outline" asChild>
                    <Link href={`/employees/${id}/chat`} data-tour="employee-test-chat">
                      <MessageSquare aria-hidden />
                      Test chat
                    </Link>
                  </Button>
                )}
                {hasUnpublishedChanges && !archived && (
                  <Button onClick={() => publish(latest.number)} data-tour="employee-publish">
                    <Rocket aria-hidden />
                    Publish v{latest.number}
                  </Button>
                )}
                <Button variant="outline" asChild>
                  <Link href={`/employees/${id}/edit`}>
                    <Pencil aria-hidden />
                    Edit
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More actions">
                      <Ellipsis aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {data.status === "ACTIVE" && (
                      <DropdownMenuItem onSelect={() => setStatus("PAUSED")}>
                        <Pause aria-hidden />
                        Pause
                      </DropdownMenuItem>
                    )}
                    {data.status === "PAUSED" && (
                      <DropdownMenuItem onSelect={() => setStatus("ACTIVE")}>
                        <Play aria-hidden />
                        Resume
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onSelect={() => setEditingTags(true)}>
                      <Tags aria-hidden />
                      Edit tags
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={duplicate}>
                      <Copy aria-hidden />
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {archived ? (
                      <DropdownMenuItem onSelect={() => setStatus("PAUSED")}>
                        <Undo2 aria-hidden />
                        Restore
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() =>
                          setConfirm({
                            title: `Archive ${latest.name}?`,
                            description:
                              "It stops working and moves to the Archived tab. Its versions are kept and you can restore it later.",
                            confirmLabel: "Archive",
                            onConfirm: () => setStatus("ARCHIVED"),
                          })
                        }
                      >
                        <Archive aria-hidden />
                        Archive
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>

          {hasUnpublishedChanges && (
            <Alert role="status">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {live === null
                    ? `This employee has never been published. You are looking at version ${latest.number}, a draft: it takes no calls or messages until it is published.`
                    : `Calls and messages are answered by version ${live}. Your latest changes are in version ${latest.number}, which only Test chat uses until it is published.`}
                </span>
                {live !== null && (
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/employees/${id}/compare?from=${live}&to=${latest.number}`}>See what changed</Link>
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
        </div>

        <Tabs value={tab} onValueChange={(t) => window.history.replaceState(null, "", `?tab=${t}`)}>
          <div className="overflow-x-auto">
            <TabsList>
              {EMPLOYEE_TABS.map((t) => (
                <TabsTrigger key={t.id} value={t.id} data-tour={`employee-tab-${t.id}`}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent value="overview" className="mt-4">
            {real && <EmployeeOverview workspaceId={workspace.id} employee={data} />}
          </TabsContent>

          <TabsContent value="setup" className="mt-4">
            <EmployeeSetup
              version={latest}
              providers={real && <ProviderOverridesForm path={`${path}/providers`} canEdit={isAdmin && !archived} />}
            />
          </TabsContent>

          <TabsContent value="knowledge" className="mt-4 grid gap-4 lg:grid-cols-2">
            <Section tour="employee-knowledge" title="Knowledge" description="Documents and sources this employee answers from.">
              {real && <EmployeeKnowledge workspaceId={workspace.id} employeeId={id} canEdit={isAdmin && !archived} />}
            </Section>

            <Section title="Tools" description="Actions this employee can take in other systems.">
              {real && <EmployeeTools workspaceId={workspace.id} employeeId={id} canEdit={isAdmin && !archived} />}
            </Section>
          </TabsContent>

          <TabsContent value="channels" className="mt-4 flex flex-col gap-4">
            <Section tour="employee-phone" title="Phone" description="Calls this employee answers and makes. Callers reach the published version.">
              {real && (
                <EmployeePhone
                  workspaceId={workspace.id}
                  employeeId={id}
                  canEdit={isAdmin && !archived}
                  live={data.status === "ACTIVE" && data.publishedVersion !== null}
                />
              )}
            </Section>

            <Section
              tour="employee-channels"
              title="Channels"
              description="Web chat, WhatsApp and email. Every channel reaches the published version, and a customer is remembered across all of them."
           
            >
              {real && (
                <EmployeeChannels
                  workspaceId={workspace.id}
                  employeeId={id}
                  name={latest.name}
                  canEdit={isAdmin && !archived}
                  live={data.status === "ACTIVE" && data.publishedVersion !== null}
                />
              )}
            </Section>

            <Section title="Share demo" description="Public links where anyone can try this employee, without signing up.">
              {real && <EmployeeDemoLinks workspaceId={workspace.id} employeeId={id} canEdit={isAdmin && !archived} />}
            </Section>

            <Section
              title="After each call"
              description="Where each call's summary, lead status and details are sent. Choose which details are taken under Edit > After each call."
            >
              {real && <EmployeeDestinations workspaceId={workspace.id} employeeId={id} canEdit={isAdmin && !archived} />}
            </Section>

            <Section title="Code" description="Call this employee from your own app through the developer API.">
              {real && <EmployeeCode workspaceId={workspace.id} employeeId={id} config={latest} />}
            </Section>

            <Section title="Message log" description="Every message in and out, on every channel, with its delivery state.">
              {real && <ChannelLog workspaceId={workspace.id} employeeId={id} />}
            </Section>
          </TabsContent>

          <TabsContent value="releases" className="mt-4 flex flex-col gap-4">
            <Section
              title="Releases"
              description="Roll a version out to a share of customers, compare a KPI, then promote or roll back."
           
            >
              {real && <EmployeeReleases workspaceId={workspace.id} employee={data} canEdit={isAdmin && !archived} onLiveChange={reload} />}
            </Section>

            <Section title="Simulations" description="Test scenarios an AI caller plays against the latest version. Failures warn on Publish; they never block it.">
              {real && (
                <EmployeeSimulations
                  workspaceId={workspace.id}
                  employeeId={id}
                  version={latest.number}
                  canEdit={isAdmin && !archived}
                  onAskAvo={isAdmin && !archived ? askAvoToFix : undefined}
                />
              )}
            </Section>

            <Section
              title="Versions"
              description="Every save is kept. Publishing chooses which version customers are served."
           
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Version</TableHead>
                    <TableHead>Saved</TableHead>
                    <TableHead className="hidden sm:table-cell">By</TableHead>
                    <TableHead className="w-48">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.versions.map((v) => (
                    <TableRow key={v.number}>
                      <TableCell>
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium tabular-nums">v{v.number}</span>
                          {v.number === live && <Badge>Live</Badge>}
                          {v.number === latest.number && <Badge variant="secondary">Latest</Badge>}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{formatDate(v.createdAt)}</TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {v.createdBy === userId ? "You" : "A teammate"}
                      </TableCell>
                      <TableCell className="space-x-2 text-right whitespace-nowrap">
                        {live !== null && v.number !== live && (
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/employees/${id}/compare?from=${live}&to=${v.number}`}>Compare with live</Link>
                          </Button>
                        )}
                        {isAdmin && !archived && v.number !== live && (
                          <Button variant="outline" size="sm" onClick={() => publish(v.number)}>
                            {live !== null && v.number < live ? "Roll back" : "Publish"}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          </TabsContent>
        </Tabs>

        <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
        {real && (
          <TagsDialog
            open={editingTags}
            onOpenChange={setEditingTags}
            path={path}
            name={latest.name}
            tags={data.tags}
            onSaved={(tags) => setData({ ...data, tags })}
          />
        )}
      </div>
    );
  };

  return (
    <Skullet data={data} sample={SAMPLE} id="employee-detail" label="Loading employee">
      {view}
    </Skullet>
  );
}
