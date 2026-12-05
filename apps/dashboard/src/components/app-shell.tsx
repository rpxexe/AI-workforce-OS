"use client";

import { OrganizationList, OrganizationSwitcher, useAuth } from "@clerk/nextjs";
import {
  BookOpen,
  Bot,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronsUpDown,
  CreditCard,
  FileChartColumn,
  LayoutDashboard,
  Lightbulb,
  MessagesSquare,
  PhoneCall,
  Route,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AvoWindow } from "@/components/assistant";
import { CommandMenu } from "@/components/command-menu";
import { GuidedTour } from "@/components/tour/guided-tour";
import { Logo, LogoMark } from "@/components/logo";
import { NavUser } from "@/components/nav-user";
import { NAV_ITEM_CLASS, ThemeToggle } from "@/components/shell-parts";
import { ErrorState } from "@/components/states";
import { Spinner } from "@/components/ui/spinner";
import { clearApiCache, useApiQuery, useRefreshing } from "@/lib/api";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { LiveNotifications, useWaitingCount } from "@/lib/live";
import { useStored, writeStored } from "@/lib/stored";
import { cn } from "@/lib/utils";
import { WorkspaceProvider, useWorkspaces } from "@/lib/workspace";

/** `advanced`: hidden from the sidebar until "Show all features" is on (still in Ctrl+K). */
type NavItem = { href: string; label: string; icon: LucideIcon; advanced?: boolean };

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/analytics", label: "Analytics", icon: ChartColumn, advanced: true },
      { href: "/reports", label: "Reports", icon: FileChartColumn, advanced: true },
    ],
  },
  {
    label: "Workforce",
    items: [
      { href: "/employees", label: "Employees", icon: Bot },
      { href: "/conversations", label: "Conversations", icon: MessagesSquare },
      { href: "/calls", label: "Calls", icon: PhoneCall },
      { href: "/customers", label: "Customers", icon: Users },
      { href: "/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/knowledge", label: "Knowledge", icon: BookOpen },
      { href: "/workflows", label: "Workflows", icon: Workflow, advanced: true },
      { href: "/marketplace", label: "Marketplace", icon: Store, advanced: true },
    ],
  },
  {
    label: "Optimize",
    items: [
      { href: "/quality", label: "Quality", icon: ShieldCheck, advanced: true },
      { href: "/improvements", label: "Improvements", icon: Lightbulb, advanced: true },
      { href: "/model-routing", label: "Model routing", icon: Route, advanced: true },
    ],
  },
];

const SETTINGS: NavItem = { href: "/settings", label: "Settings", icon: Settings };
const BILLING: NavItem = { href: "/billing", label: "Billing", icon: CreditCard };
const NAV = [...NAV_GROUPS.flatMap((group) => group.items), BILLING, SETTINGS];


/** Pages that go edge to edge, without the shell's padding and width limit. */
const FULL_BLEED = ["/conversations"];

const isActive = (pathname: string, href: string) => (href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(href));

function NavLink({ href, label, icon: Icon }: NavItem) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive(pathname, href)} tooltip={label} className={NAV_ITEM_CLASS}>
        <Link href={href} onClick={() => setOpenMobile(false)} data-tour={`nav-${href}`}>
          <Icon aria-hidden />
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
      {href === "/conversations" && <WaitingBadge />}
    </SidebarMenuItem>
  );
}

/** Conversations waiting for a person, unassigned; updated live. */
function WaitingBadge() {
  const waiting = useWaitingCount();
  if (waiting === 0) return null;
  return (
    <SidebarMenuBadge className="bg-warning/20 text-foreground peer-data-[active=true]/menu-button:text-foreground" aria-label={`${waiting} waiting for a person`}>
      {waiting > 99 ? "99+" : waiting}
    </SidebarMenuBadge>
  );
}

// Single-line select-style box, like the account picker at the top of the shadcn Mail example.
function Brand({ name }: { name: string }) {
  return (
    <>
      <Bot aria-hidden />
      <span className="truncate font-medium">{name}</span>
    </>
  );
}

const SWITCHER_CLASS = "h-9 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground";

function WorkspaceSwitcher() {
  const state = useWorkspaces();
  const { isMobile } = useSidebar();
  if (!state.workspace) {
    if (state.loading) return <Skeleton className="h-9 w-full" />;
    return (
      <SidebarMenuButton variant="outline" className={SWITCHER_CLASS} tooltip="Avoxbot" asChild>
        <Link href="/dashboard">
          <Brand name="No workspace" />
        </Link>
      </SidebarMenuButton>
    );
  }
  const { workspace, workspaces = [], select } = state;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          variant="outline"
          className={SWITCHER_CLASS}
          aria-label={`Workspace: ${workspace.name}. Switch workspace`}
        >
          <Brand name={workspace.name} />
          <ChevronsUpDown className="ml-auto" aria-hidden />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side={isMobile ? "bottom" : "right"}
        sideOffset={4}
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem key={w.id} onSelect={() => select(w.id)}>
            <Avatar size="sm" className="rounded-md after:rounded-md" aria-hidden>
              <AvatarFallback className="rounded-md bg-transparent font-medium text-foreground">{w.name.charAt(0).toUpperCase()}</AvatarFallback>
            </Avatar>

            <span className="truncate">{w.name}</span>
            {w.id === workspace.id && <Check className="ml-auto" aria-label="Current" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings?tab=workspaces">Manage workspaces</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SHOW_ALL_KEY = "nav-show-all";

/** New users see the core pages only; this switch shows the advanced ones too. */
function ShowAllSwitch({ on }: { on: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div data-tour="nav-show-all" className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 group-data-[collapsible=icon]:hidden">
          <Label htmlFor="nav-show-all" className="text-xs font-normal text-sidebar-foreground/70">
            Show all features
          </Label>
          <Switch id="nav-show-all" size="sm" checked={on} onCheckedChange={(v) => writeStored("local", SHOW_ALL_KEY, v ? "1" : null)} />
        </div>
      </TooltipTrigger>
      <TooltipContent side="right">Analytics, reports, workflows, marketplace, quality, improvements and model routing</TooltipContent>
    </Tooltip>
  );
}

function AppSidebar() {
  const showAll = useStored("local", SHOW_ALL_KEY) !== null;
  const groups = NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => showAll || !item.advanced) })).filter((group) => group.items.length > 0);
  return (
    <Sidebar collapsible="icon">
      {/* h-14 matches the page header, so both bottom borders form one line. */}
      <SidebarHeader className="h-14 justify-center border-b">
        <Link href="/dashboard" aria-label="Avoxbot home" className="flex items-center px-2 text-sidebar-foreground group-data-[collapsible=icon]:px-1">
          <Logo className="group-data-[collapsible=icon]:hidden" />
          <LogoMark className="hidden group-data-[collapsible=icon]:block" />
        </Link>
      </SidebarHeader>

      <SidebarContent className="gap-0">
        <SidebarGroup className="pb-0.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <WorkspaceSwitcher />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {groups.map((group) => (
          <SidebarGroup key={group.label} className="py-0.5">
            {/* -mt-6 matches h-6 so the hidden label takes no space when collapsed. */}
            <SidebarGroupLabel className="h-6 group-data-[collapsible=icon]:-mt-6">{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => (
                  <NavLink key={item.href} {...item} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="border-t">
        <SidebarMenu>
          <NavLink {...BILLING} />
          <NavLink {...SETTINGS} />
        </SidebarMenu>
        <ShowAllSwitch on={showAll} />
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** Pages always render (each shows its own loading state); only a failed workspace load replaces them. */
function WorkspaceGate({ children }: { children: ReactNode }) {
  const state = useWorkspaces();
  if (state.error && !state.workspace) return <ErrorState message={state.error.message} onRetry={state.reload} />;
  return children;
}

function ChooseOrganization() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-10 text-center">
      <h1 className="text-xl font-semibold tracking-tight">Choose an organization</h1>
      <p className="text-sm text-muted-foreground">
        Everything in Avoxbot belongs to an organization. Create one, or pick one you have been invited to.
      </p>
      <OrganizationList hidePersonal afterSelectOrganizationUrl="/dashboard" afterCreateOrganizationUrl="/dashboard" />
    </div>
  );
}

/** G then this letter opens the page (shown in the command menu). */
const GO_KEYS: Record<string, string> = {
  "/dashboard": "d",
  "/analytics": "a",
  "/reports": "r",
  "/employees": "e",
  "/conversations": "c",
  "/calls": "o",
  "/customers": "u",
  "/calendar": "l",
  "/knowledge": "k",
  "/workflows": "w",
  "/marketplace": "p",
  "/quality": "q",
  "/improvements": "i",
  "/model-routing": "m",
  "/billing": "b",
  "/settings": "s",
};
const COMMAND_PAGES = [
  ...NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label }))),
  { ...BILLING, group: "Account" },
  { ...SETTINGS, group: "Account" },
].map((page) => ({ ...page, key: GO_KEYS[page.href] }));

export function AppShell({ children, defaultOpen }: { children: ReactNode; defaultOpen: boolean }) {
  const { isLoaded, orgId, userId } = useAuth();
  const pathname = usePathname();
  const title = NAV.find(({ href }) => isActive(pathname, href))?.label;
  const refreshing = useRefreshing();
  // Cached responses belong to one user in one organization: drop them when either changes or the user signs out.
  useEffect(() => clearApiCache, [userId, orgId]);

  // Keyed by organization: switching it discards every piece of the previous tenant's data.
  return (
    <WorkspaceProvider key={orgId ?? ""} orgId={orgId ?? null}>
      <LiveNotifications>
      <TooltipProvider>
        <SidebarProvider defaultOpen={defaultOpen}>
          <AppSidebar />
          {/* min-w-0: lets truncated text shrink instead of widening the page past the viewport. Exactly the window's
              height: the header stays put and only the content under it scrolls, so its scrollbar starts below the header. */}
          <SidebarInset className="h-svh min-w-0 overflow-hidden">
            {/* Three columns: the page title, the search box centred, the account controls. */}
            <header className="z-10 grid h-14 shrink-0 grid-cols-[auto_1fr_auto] items-center gap-2 border-b bg-background/80 px-4 backdrop-blur md:grid-cols-[1fr_minmax(0,24rem)_1fr]">
              <div className="flex min-w-0 items-center gap-2">
                <SidebarTrigger className="-ml-1" />
                <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
                <span className="truncate text-sm font-medium">{title}</span>
              </div>
              <div className="flex justify-center" data-tour="command-menu">{orgId && <CommandMenu pages={COMMAND_PAGES} />}</div>
              <div className="flex items-center justify-end gap-2">
                {refreshing && <Spinner className="text-muted-foreground" aria-label="Refreshing" />}
                {orgId && <AvoWindow />}
                <OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/dashboard" afterCreateOrganizationUrl="/dashboard" />
                <ThemeToggle />
              </div>
            </header>
            {/* The page's scroll area. The gutter stays reserved when a page is short (a skeleton), so content doesn't
                jump sideways when it loads. */}
            <div data-slot="page-scroll" className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              {/* The inbox goes edge to edge, and on desktop fills the height left under any banner. Decided by the URL, not
                  by a marker in the page: Next keeps a page you left in the DOM (hidden), so a marker would outlive it. */}
              <div className={cn("mx-auto w-full", FULL_BLEED.some((p) => pathname.startsWith(p)) ? "lg:flex lg:h-full lg:flex-col" : "p-4 md:p-6")}>
                {orgId && <SuspendedBanner />}
                {isLoaded && !orgId ? <ChooseOrganization /> : <WorkspaceGate>{children}</WorkspaceGate>}
              </div>
            </div>
          </SidebarInset>
          {orgId && <GuidedTour />}
        </SidebarProvider>
      </TooltipProvider>
      </LiveNotifications>
    </WorkspaceProvider>
  );
}

/** Phase 19: a platform admin suspended this organization; reads work, writes and AI replies are refused by the API. */
function SuspendedBanner() {
  const { data } = useApiQuery<{ suspended: boolean }>("/organization/status");
  if (!data?.suspended) return null;
  return (
    <Alert variant="destructive" className="mb-4">
      <ShieldAlert aria-hidden />
      <AlertTitle>This organization is suspended</AlertTitle>
      <AlertDescription>You can view your data, but changes and AI replies are paused. Contact support.</AlertDescription>
    </Alert>
  );
}
