import type { Metadata } from "next";
import Link from "next/link";
import { AuthFrame } from "@/components/auth/frame";
import { AuthProvider } from "@/components/auth-provider";
import { Logo } from "@/components/logo";

// Reset and invitation links carry their secret in the address: never send it along to another site.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthProvider>
      <AuthFrame
        brand={
          <Link href="/" aria-label="Avoxbot home" className="self-start">
            <Logo className="h-6 text-foreground" />
          </Link>
        }
      >
        {children}
      </AuthFrame>
    </AuthProvider>
  );
}
