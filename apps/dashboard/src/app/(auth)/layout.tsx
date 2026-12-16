import type { Metadata } from "next";
import Link from "next/link";
import { AuthProvider } from "@/components/auth-provider";
import { Logo } from "@/components/logo";

// Reset and invitation links carry their secret in the address: never send it along to another site.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthProvider>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 bg-muted/40 p-4">
        <Link href="/" aria-label="Avoxbot home">
          <Logo className="h-8 text-foreground" />
        </Link>
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </AuthProvider>
  );
}
