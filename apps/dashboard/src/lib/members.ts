"use client";

import { useApiQuery } from "@/lib/api";
import { useAuth } from "@/lib/auth-client";

export type Member = { id: string; name: string };

/** A row of /api/auth/organization/list-members. `role`: "owner", "admin" or "member". */
export type Membership = { id: string; userId: string; role: string; user: { name: string; email: string; image?: string | null } };

/** Everyone in the active organization; nothing is loaded until `enabled` and an organization is chosen. */
export function useMemberships(enabled = true) {
  const { orgId } = useAuth();
  const { data, error, reload } = useApiQuery<{ members: Membership[] }>(enabled && orgId ? "/auth/organization/list-members" : null);
  return { memberships: data?.members, error, reload };
}

/** The organization's members, for assigning conversations and naming agents. */
export function useMembers() {
  const { userId } = useAuth();
  const list: Member[] = (useMemberships().memberships ?? []).map((m) => ({ id: m.userId, name: m.user.name }));
  const nameOf = (id: string | null) =>
    id === null ? "Unassigned" : id === userId ? "You" : (list.find((m) => m.id === id)?.name ?? "A teammate");
  return { me: userId ?? null, list, nameOf };
}
