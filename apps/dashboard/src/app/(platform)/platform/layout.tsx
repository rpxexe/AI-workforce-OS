import { AuthProvider } from "@/components/auth-provider";
import { cookies } from "next/headers";
import { PlatformShell } from "@/components/platform/shell";

// Phase 19: the platform area has its own sign-in (never Clerk) and its own frame, outside the organization app shell.
export default async function PlatformLayout({ children }: LayoutProps<"/platform">) {
  // Same cookie the sidebar writes when it is toggled, so a reload keeps it collapsed or expanded.
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <AuthProvider>
      <PlatformShell defaultOpen={sidebarOpen}>{children}</PlatformShell>
    </AuthProvider>
  );
}
