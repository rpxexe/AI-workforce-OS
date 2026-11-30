import { PlatformShell } from "@/components/platform/shell";

// Phase 19: the platform area has its own sign-in (never Clerk) and its own frame, outside the organization app shell.
export default function PlatformLayout({ children }: LayoutProps<"/platform">) {
  return <PlatformShell>{children}</PlatformShell>;
}
