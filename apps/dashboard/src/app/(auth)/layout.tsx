import { AuthProvider } from "@/components/auth-provider";
import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthProvider>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 bg-muted/40 p-4">
        <Logo className="h-8 text-foreground" />
        {children}
      </main>
    </AuthProvider>
  );
}
