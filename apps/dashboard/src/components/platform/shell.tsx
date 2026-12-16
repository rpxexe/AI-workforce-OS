"use client";

import type { PlatformMe } from "@workforce/shared";
import { Activity, BarChart3, CalendarCheck2, Megaphone, Building2, ClipboardCheck, EllipsisVertical, EyeOff, History, LayoutDashboard, LogOut, ShieldCheck, ShieldUser, Timer, UserCog, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Logo, LogoMark } from "@/components/logo";
import { PlatformCommandMenu, type PlatformCommandPage } from "@/components/platform/command-menu";
import { NAV_ITEM_CLASS, ThemeToggle } from "@/components/shell-parts";
import { ErrorState } from "@/components/states";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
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
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiRequestError, clearApiCache, useApi, useApiQuery, useRefreshing } from "@/lib/api";

/** Pages that open without a platform session. */
const OPEN = ["/platform/login", "/platform/enroll"];

type NavItem = { href: string; label: string; icon: LucideIcon };

// Grouped like the organization app's sidebar, so both frames read the same.
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { href: "/platform", label: "Dashboard", icon: LayoutDashboard },
      { href: "/platform/organizations", label: "Organizations", icon: Building2 },
      { href: "/platform/usage", label: "Usage", icon: BarChart3 },
      { href: "/platform/health", label: "Health", icon: Activity },
      { href: "/platform/status", label: "Status incidents", icon: Megaphone },
      { href: "/platform/demo-requests", label: "Demo requests", icon: CalendarCheck2 },
    ],
  },
  {
    label: "Marketplace",
    items: [{ href: "/platform/marketplace", label: "Marketplace review", icon: ClipboardCheck }],
  },
  {
    label: "Security",
    items: [
      { href: "/platform/audit", label: "Audit log", icon: History },
      { href: "/platform/admins", label: "Admins", icon: ShieldUser },
    ],
  },
];
const ACCOUNT: NavItem = { href: "/platform/account", label: "Account", icon: UserCog };
const NAV = [...NAV_GROUPS.flatMap((g) => g.items), ACCOUNT];

const isActive = (pathname: string, href: string) => (href === "/platform" ? pathname === "/platform" : pathname.startsWith(href));

/** G then this letter opens the page (shown in the command menu). */
const GO_KEYS: Record<string, string> = {
  "/platform": "d",
  "/platform/organizations": "o",
  "/platform/usage": "u",
  "/platform/health": "h",
  "/platform/marketplace": "m",
  "/platform/audit": "l",
  "/platform/admins": "a",
  "/platform/account": "c",
};
const COMMAND_PAGES: PlatformCommandPage[] = [
  ...NAV_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, group: g.label }))),
  { ...ACCOUNT, group: "Account" },
].map((page) => ({ ...page, key: GO_KEYS[page.href] }));

/** The platform frame, separate from the organization app shell: no customer session, organization or workspace. */
export function PlatformShell({ children, defaultOpen }: { children: ReactNode; defaultOpen: boolean }) {
  const pathname = usePathname();
  // Outside the organization app shell, so it brings its own TooltipProvider (RelativeTime and others need one).
  return (
    <TooltipProvider>
      {OPEN.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ? <OpenFrame>{children}</OpenFrame> : <SignedIn defaultOpen={defaultOpen}>{children}</SignedIn>}
    </TooltipProvider>
  );
}

const SECURITY_NOTES: { icon: LucideIcon; text: string }[] = [
  { icon: ShieldCheck, text: "2FA on every sign-in" },
  { icon: Timer, text: "30-minute idle sessions" },
  { icon: EyeOff, text: "Metadata only" },
];

/** The blurred blobs behind the sign-in card: theme chart colours (blue, teal, amber, rose; no violet), so they follow light and dark mode. */
const BLOBS = [
  "-top-1/4 -left-1/4 size-[60vmax] bg-chart-1",
  "-right-1/4 -bottom-1/3 size-[55vmax] bg-chart-2 [animation-delay:-7s]",
  "top-1/3 left-1/2 size-[40vmax] bg-chart-3 [animation-delay:-14s]",
  "-bottom-1/4 left-0 size-[35vmax] bg-chart-5 [animation-delay:-4s]",
];

/** Sign-in, verification and account setup: a solid rounded card over a slowly drifting gradient mesh. */
function OpenFrame({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-svh flex-col items-center justify-center overflow-hidden bg-background p-4 md:p-6">
      {/* Decoration only: blurred blobs, drifting unless the viewer asked for reduced motion. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {BLOBS.map((b) => (
          <div key={b} className={`absolute rounded-full opacity-35 blur-[100px] motion-safe:animate-drift dark:opacity-25 ${b}`} />
        ))}
        {/* A faint dot texture over the colour, so the large gradient does not look flat or band. */}
        <div className="absolute inset-0 bg-[radial-gradient(var(--foreground)_1px,transparent_1px)] [background-size:24px_24px] opacity-[0.04]" />
      </div>

      <div className="flex w-full max-w-[30rem] flex-col gap-5">
        <Card className="gap-0 rounded-3xl border-border/60 bg-background/90 py-0 shadow-2xl backdrop-blur-xl">
          <CardContent className="flex flex-col gap-6 p-7 md:p-9 [@media(max-height:800px)]:gap-4 [@media(max-height:800px)]:md:p-7">
            <Link href="/platform/login" className="flex items-center gap-2 self-start" aria-label="Avoxbot platform sign-in">
              <Logo className="h-6 text-foreground" />
              <Badge variant="secondary" className="rounded-full">
                Platform
              </Badge>
            </Link>
            {children}
          </CardContent>
        </Card>
        <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground [@media(max-height:800px)]:hidden">
          {SECURITY_NOTES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-1.5">
              <Icon className="size-3.5" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

function NavLink({ href, label, icon: Icon }: NavItem) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive(pathname, href)} tooltip={label} className={NAV_ITEM_CLASS}>
        <Link href={href} onClick={() => setOpenMobile(false)}>
          <Icon aria-hidden />
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

/** The signed-in platform admin at the bottom of the sidebar, like NavUser in the organization app. */
function PlatformUser({ me, onSignOut }: { me: PlatformMe | undefined; onSignOut: () => void }) {
  const { isMobile, setOpenMobile } = useSidebar();
  if (!me) return <Skeleton className="h-12 w-full" />;
  const { name, email } = me.admin;
  const identity = (
    <>
      <Avatar className="size-8 rounded-lg">
        <AvatarFallback className="rounded-lg">{initials(name || email)}</AvatarFallback>
      </Avatar>
      <span className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-medium">{name || "Platform admin"}</span>
        <span className="truncate text-xs text-muted-foreground">{email}</span>
      </span>
    </>
  );
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground" aria-label={`Account: ${name || email}`}>
              {identity}
              <EllipsisVertical className="ml-auto size-4" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-56" side={isMobile ? "bottom" : "right"} align="end" sideOffset={4}>
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">{identity}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={ACCOUNT.href} onClick={() => setOpenMobile(false)}>
                <UserCog aria-hidden />
                Account and security
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onSignOut}>
              <LogOut aria-hidden />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function PlatformSidebar({ me, onSignOut }: { me: PlatformMe | undefined; onSignOut: () => void }) {
  return (
    <Sidebar collapsible="icon">
      {/* h-14 matches the page header, so both bottom borders form one line. */}
      <SidebarHeader className="h-14 justify-center border-b">
        <Link href="/platform" aria-label="Platform home" className="flex items-center gap-2 px-2 text-sidebar-foreground group-data-[collapsible=icon]:px-1">
          <Logo className="group-data-[collapsible=icon]:hidden" />
          <LogoMark className="hidden group-data-[collapsible=icon]:block" />
          <Badge variant="outline" className="group-data-[collapsible=icon]:hidden">
            Platform
          </Badge>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {NAV_GROUPS.map((group) => (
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
          <NavLink {...ACCOUNT} />
        </SidebarMenu>
        <PlatformUser me={me} onSignOut={onSignOut} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function SignedIn({ children, defaultOpen }: { children: ReactNode; defaultOpen: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const api = useApi();
  const refreshing = useRefreshing();
  // A 401 here sends the browser to /platform/login (lib/api.ts); until then nothing is shown.
  const me = useApiQuery<PlatformMe>("/platform/auth/me");
  const signedOut = me.error instanceof ApiRequestError && me.error.status === 401;

  const signOut = async () => {
    await api("/platform/auth/logout", { method: "POST", toast: false }).catch(() => {});
    clearApiCache();
    router.replace("/platform/login");
  };

  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <PlatformSidebar me={me.data} onSignOut={signOut} />
      {/* Same frame as the organization app: the header stays put and only the content under it scrolls. */}
      <SidebarInset className="h-svh min-w-0 overflow-hidden">
        <header className="z-10 grid h-14 shrink-0 grid-cols-[auto_1fr_auto] items-center gap-2 border-b bg-background/80 px-4 backdrop-blur md:grid-cols-[1fr_minmax(0,24rem)_1fr]">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
            <span className="truncate text-sm font-medium">{NAV.find(({ href }) => isActive(pathname, href))?.label}</span>
          </div>
          <div className="flex justify-center">{me.data && <PlatformCommandMenu pages={COMMAND_PAGES} onSignOut={signOut} />}</div>
          <div className="flex items-center justify-end gap-2">
            {refreshing && <Spinner className="text-muted-foreground" aria-label="Refreshing" />}
            <ThemeToggle />
          </div>
        </header>
        <div data-slot="page-scroll" className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div className="mx-auto w-full p-4 md:p-6">
            {/* Pages always render (each shows its own loading state); signed out, they give way to the redirect. */}
            {signedOut ? null : me.error ? <ErrorState message={me.error.message} onRetry={me.reload} /> : children}
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
