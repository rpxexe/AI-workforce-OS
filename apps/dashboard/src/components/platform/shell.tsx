"use client";

import type { PlatformMe } from "@workforce/shared";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiRequestError, clearApiCache, useApi, useApiQuery } from "@/lib/api";

/** Pages that open without a platform session. */
const OPEN = ["/platform/sign-in", "/platform/enroll"];

/** The platform frame: a header with the signed-in admin; any other page needs a session, else it goes to the platform sign-in. */
export function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Outside the organization app shell, so it brings its own TooltipProvider (RelativeTime and others need one).
  return <TooltipProvider>{OPEN.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ? <OpenFrame>{children}</OpenFrame> : <SignedIn>{children}</SignedIn>}</TooltipProvider>;
}

function OpenFrame({ children }: { children: ReactNode }) {
  return (
      <main className="flex flex-1 flex-col items-center justify-center gap-6 bg-muted/40 p-4">
        <div className="flex items-center gap-2">
          <Logo className="h-8 text-foreground" />
          <Badge variant="outline">Platform</Badge>
        </div>
        {children}
      </main>
  );
}

function SignedIn({ children }: { children: ReactNode }) {
  const router = useRouter();
  const api = useApi();
  const me = useApiQuery<PlatformMe>("/platform/auth/me");
  const signedOut = me.error instanceof ApiRequestError && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/platform/sign-in");
  }, [signedOut, router]);

  const signOut = async () => {
    await api("/platform/auth/logout", { method: "POST", toast: false }).catch(() => {});
    clearApiCache();
    router.replace("/platform/sign-in");
  };

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4">
        <Link href="/platform" className="flex items-center gap-2" aria-label="Platform home">
          <Logo className="h-6 text-foreground" />
          <Badge variant="outline">Platform</Badge>
        </Link>
        {me.data && (
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm text-muted-foreground">{me.data.admin.email}</span>
            <Button variant="ghost" size="sm" onClick={signOut}>
              <LogOut aria-hidden /> Sign out
            </Button>
          </div>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6">
        {/* Pages always render (each shows its own loading state), as in the app shell: holding them back until the session check
            answers would drop the page from Next's instant-navigation render. Signed out, they give way to the redirect. */}
        {signedOut ? null : me.error ? <ErrorState message={me.error.message} onRetry={me.reload} /> : children}
      </main>
    </div>
  );
}
