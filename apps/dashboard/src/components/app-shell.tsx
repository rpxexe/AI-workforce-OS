"use client";

import { OrganizationList, OrganizationSwitcher, useAuth } from "@clerk/nextjs";
import {
  BookOpen,
  Bot,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CreditCard,
  Ellipsis,
  FileChartColumn,
  LayoutDashboard,
  Lightbulb,
  MessagesSquare,
  PhoneCall,
  Pin,
  PinOff,
  UserRoundPlus,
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
import { useEffect, useState, type ReactNode } from "react";
import { AvoWindow } from "@/components/assistant";
import { CommandMenu } from "@/components/command-menu";
import { Logo, LogoMark } from "@/components/logo";
import { NavUser } from "@/components/nav-user";
import { NAV_ITEM_CLASS, ThemeToggle } from "@/components/shell-parts";
import { ErrorState } from "@/components/states";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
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
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LiveNotifications, useWaitingCount } from "@/lib/live";
import { useStored, writeStored } from "@/lib/stored";
import { cn } from "@/lib/utils";
import { WorkspaceProvider, useIsAdmin, useWorkspaces } from "@/lib/workspace";

/** `advanced`: listed under the "More" row until pinned into the menu (still in Ctrl+K). */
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
/** The describe-to-create page: reached from the Quick create button and Ctrl+K, not from the menu. */
const HOME: NavItem = { href: "/create", label: "Quick create", icon: UserRoundPlus };
const NAV = [HOME, ...NAV_GROUPS.flatMap((group) => group.items), BILLING, SETTINGS];


/** Pages that go edge to edge, without the shell's padding and width limit. */
const FULL_BLEED = ["/conversations"];

const isActive = (pathname: string, href: string) => (href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(href));

/** `pin`: an advanced page's pin button; `on` while it is pinned into the menu. */
function NavLink({ href, label, icon: Icon, pin }: NavItem & { pin?: { on: boolean; toggle: () => void } }) {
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
      {pin && (
        <SidebarMenuAction showOnHover onClick={pin.toggle} aria-label={pin.on ? `Unpin ${label}` : `Pin ${label} to the menu`} title={pin.on ? "Unpin" : "Pin to menu"}>
          {pin.on ? <PinOff aria-hidden /> : <Pin aria-hidden />}
        </SidebarMenuAction>
      )}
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

/** Advanced pages pinned into the menu: their hrefs, space-separated. */
const PINNED_KEY = "nav-pinned";

/**
 * The "More" row stays right under the menu, closed on every load; open, it reads "Less" and the unpinned
 * advanced pages slide open below it, each with a pin. The row keeps its size so only the list moves.
 */
function MoreToggle({ on, count, onToggle }: { on: boolean; count: number; onToggle: () => void }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-tour="nav-show-all"
        aria-expanded={on}
        aria-label={on ? "Hide advanced pages" : `Show ${count} more pages`}
        tooltip={on ? "Less" : "More"}
        onClick={onToggle}
        className="h-8 text-sidebar-foreground/70"
      >
        <Ellipsis aria-hidden />
        <span>{on ? "Less" : "More"}</span>
        <ChevronRight className={cn("ml-auto transition-transform duration-200", on && "rotate-90")} aria-hidden />
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Icon-only sidebar: "More" opens its pages in a side menu, so the narrow rail never grows a scrollbar. */
function MoreMenu({ items }: { items: NavItem[] }) {
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton tooltip="More" aria-label={`Show ${items.length} more pages`} className="text-sidebar-foreground/70">
            <Ellipsis aria-hidden />
            <span>More</span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="min-w-44">
          {items.map(({ href, label, icon: Icon }) => (
            <DropdownMenuItem key={href} asChild>
              <Link href={href}>
                <Icon aria-hidden />
                {label}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

/** The sidebar's one way to hire: opens the describe page (Home). Admins only; members cannot create employees. */
function QuickCreate() {
  const isAdmin = useIsAdmin();
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  if (!isAdmin) return null;
  const here = pathname === HOME.href;
  return (
    <SidebarMenuItem className="mt-2">
      <SidebarMenuButton
        asChild
        tooltip="Quick create: describe a new employee"
        className={cn(
          "h-9 rounded-lg bg-primary font-medium text-primary-foreground shadow-sm transition-[background-color,box-shadow]",
          "hover:bg-primary/90 hover:text-primary-foreground hover:shadow-md active:bg-primary/90 active:text-primary-foreground",
          here && "ring-2 ring-primary/30 ring-offset-1 ring-offset-sidebar",
        )}
      >
        <Link href={HOME.href} onClick={() => setOpenMobile(false)} aria-current={here ? "page" : undefined}>
          <UserRoundPlus aria-hidden />
          <span>Quick create</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function AppSidebar() {
  const [showMore, setShowMore] = useState(false);
  const { state, isMobile } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const pinned = (useStored("local", PINNED_KEY) ?? "").split(" ").filter(Boolean);
  const togglePin = (href: string) =>
    writeStored("local", PINNED_KEY, (pinned.includes(href) ? pinned.filter((h) => h !== href) : [...pinned, href]).join(" ") || null);
  const inMenu = (item: NavItem) => !item.advanced || pinned.includes(item.href);
  const groups = NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter(inMenu) })).filter((group) => group.items.length > 0);
  const more = NAV_GROUPS.flatMap((group) => group.items).filter((item) => !inMenu(item));
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="h-14 justify-center">
        <Link href="/dashboard" aria-label="Avoxbot home" className="flex items-center px-2 text-sidebar-foreground group-data-[collapsible=icon]:px-1">
          <Logo className="group-data-[collapsible=icon]:hidden" />
          <LogoMark className="hidden group-data-[collapsible=icon]:block" />
        </Link>
      </SidebarHeader>

      {/* The scrollbar's gutter stands in for the groups' right padding, so the menu reaches the scrollbar when it shows. */}
      <SidebarContent className="gap-0 [scrollbar-gutter:stable] [scrollbar-width:thin] *:data-[slot=sidebar-group]:pr-0 group-data-[collapsible=icon]:[scrollbar-gutter:auto] group-data-[collapsible=icon]:*:data-[slot=sidebar-group]:pr-2">
        <SidebarGroup className="pb-0.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <WorkspaceSwitcher />
            </SidebarMenuItem>
            <QuickCreate />
          </SidebarMenu>
        </SidebarGroup>
        {groups.map((group) => (
          <SidebarGroup key={group.label} className="py-0.5">
            {/* -mt-6 matches h-6 so the hidden label takes no space when collapsed. */}
            <SidebarGroupLabel className="h-6 group-data-[collapsible=icon]:pointer-events-none group-data-[collapsible=icon]:-mt-6">{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => (
                  <NavLink key={item.href} {...item} pin={item.advanced ? { on: true, toggle: () => togglePin(item.href) } : undefined} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
        {more.length > 0 && (
          <SidebarGroup className="py-0.5">
            {collapsed ? (
              <SidebarMenu className="gap-0.5">
                <MoreMenu items={more} />
              </SidebarMenu>
            ) : (
              <Collapsible open={showMore} onOpenChange={setShowMore}>
                <SidebarMenu className="gap-0.5">
                  <MoreToggle on={showMore} count={more.length} onToggle={() => setShowMore((v) => !v)} />
                </SidebarMenu>
                <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
                  <SidebarMenu className="gap-0.5 pt-0.5">
                    {more.map((item) => (
                      <NavLink key={item.href} {...item} pin={{ on: false, toggle: () => togglePin(item.href) }} />
                    ))}
                  </SidebarMenu>
                </CollapsibleContent>
              </Collapsible>
            )}
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <NavLink {...BILLING} />
          <NavLink {...SETTINGS} />
        </SidebarMenu>
        <NavUser />
      </SidebarFooter>
      {/* Click the edge to collapse; no hover line (it read as a stray border on the inset layout). */}
      <SidebarRail className="hover:after:bg-transparent" />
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
  "/create": "n",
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
  { ...HOME, group: "Overview" },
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
  const fullBleed = FULL_BLEED.some((p) => pathname.startsWith(p));

  // Keyed by organization: switching it discards every piece of the previous tenant's data.
  return (
    <WorkspaceProvider key={orgId ?? ""} orgId={orgId ?? null}>
      <LiveNotifications>
      <TooltipProvider>
        <SidebarProvider defaultOpen={defaultOpen}>
          <AppSidebar />
          {/* min-w-0: lets truncated text shrink instead of widening the page past the viewport. Pages scroll the window,
              so the card's rounded bottom comes into view only at the end; the header sticks. The inbox is exactly the
              window's height instead, with its own scrolling panes. */}
          <SidebarInset className={cn("min-w-0", fullBleed && "h-svh overflow-hidden md:h-[calc(100svh-1rem)]")}>
            {/* Three columns: the page title, the search box centred, the account controls. */}
            <header className="sticky top-0 z-10 grid md:rounded-t-xl h-14 shrink-0 grid-cols-[auto_1fr_auto] items-center gap-2 border-b bg-background/80 px-4 backdrop-blur md:px-6 md:grid-cols-[1fr_minmax(0,24rem)_1fr]">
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
            <div data-slot="page-scroll" className={cn("flex-1", fullBleed && "min-h-0 overflow-y-auto")}>
              {/* The inbox goes edge to edge, and on desktop fills the height left under any banner. Decided by the URL, not
                  by a marker in the page: Next keeps a page you left in the DOM (hidden), so a marker would outlive it. */}
              <div className={cn("mx-auto w-full", fullBleed ? "lg:flex lg:h-full lg:flex-col" : "p-4 md:p-6")}>
                {orgId && <SuspendedBanner />}
                {isLoaded && !orgId ? <ChooseOrganization /> : <WorkspaceGate>{children}</WorkspaceGate>}
              </div>
            </div>
          </SidebarInset>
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
