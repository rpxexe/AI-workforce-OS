import type { Metadata } from "next";
import Link from "next/link";
import { CallPanel } from "@/components/auth/call-panel";
import { AuthProvider } from "@/components/auth-provider";
import { Logo } from "@/components/logo";

// Reset and invitation links carry their secret in the address: never send it along to another site.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthProvider>
      <div className="grid flex-1 bg-card lg:grid-cols-2">
        <main className="flex min-h-svh flex-col gap-10 px-6 py-8 sm:px-12 sm:py-12">
          <Link href="/" aria-label="Avoxbot home" className="self-start rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <Logo className="h-7 text-foreground" />
          </Link>
          <div className="mx-auto flex w-full max-w-sm flex-1 flex-col sm:justify-center">{children}</div>
        </main>
        <CallPanel />
      </div>
    </AuthProvider>
  );
}
