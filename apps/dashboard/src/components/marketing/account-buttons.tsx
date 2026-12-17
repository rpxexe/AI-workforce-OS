"use client";

import { ArrowRight, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The landing page stays static and loads no sign-in code, so this reads a cookie the API sets beside the session
// (apps/api/src/identity.ts). It says only that someone is signed in, and opens nothing.
const signedIn = () => document.cookie.split("; ").includes("signed_in=1");
const never = () => () => {};

/** Signed in: one Dashboard button. Otherwise Sign in and Get started. The server render shows the signed-out pair. */
export function AccountButtons({ stacked = false }: { stacked?: boolean }) {
  const inside = useSyncExternalStore(never, signedIn, () => false);
  if (inside)
    return (
      <Button className={cn("rounded-xl text-[15px]", !stacked && "ml-1")} asChild>
        <Link href="/dashboard">
          <LayoutDashboard aria-hidden />
          Dashboard
        </Link>
      </Button>
    );
  return (
    <>
      <Button variant="ghost" className={cn(!stacked && "text-[15px]")} asChild>
        <Link href="/sign-in">Sign in</Link>
      </Button>
      <Button className={cn(!stacked && "ml-1 rounded-xl text-[15px]")} asChild>
        <Link href="/sign-up">
          Get started {stacked && <ArrowRight />}
        </Link>
      </Button>
    </>
  );
}
