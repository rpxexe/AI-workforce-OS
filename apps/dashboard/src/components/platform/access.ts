"use client";

import type { PlatformMe, PlatformPermission } from "@workforce/shared";
import { useApiQuery } from "@/lib/api";

/** What the signed-in platform admin may change. Only hides what would be refused: the API checks every request itself. */
export function usePlatformAccess() {
  const admin = useApiQuery<PlatformMe>("/platform/auth/me").data?.admin;
  return { owner: admin?.role === "OWNER", can: (permission: PlatformPermission) => admin?.permissions.includes(permission) ?? false };
}
