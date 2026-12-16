"use client";

import { Link2Off, Users } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AuthPanel } from "@/components/auth/frame";
import { AuthScreen, TextLink } from "@/components/auth/parts";
import { LoadingState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";
import { openFresh, signOut, useAuth } from "@/lib/auth-client";

type Invitation = { organizationName: string; inviterEmail: string; role: string };

export default function AcceptInvitationPage() {
  const api = useApi();
  const id = useSearchParams().get("id") ?? "";
  const { isLoaded, user } = useAuth();
  const here = `/accept-invitation?id=${encodeURIComponent(id)}`;
  const invitation = useApiQuery<Invitation>(user && id ? `/auth/organization/get-invitation?id=${encodeURIComponent(id)}` : null);
  const [busy, setBusy] = useState(false);

  const answer = async (action: "accept" | "reject") => {
    setBusy(true);
    try {
      await api(`/auth/organization/${action}-invitation`, { method: "POST", body: { invitationId: id } });
      openFresh("/dashboard");
    } catch {
      setBusy(false);
    }
  };

  if (!isLoaded) return <AuthPanel><LoadingState rows={2} /></AuthPanel>;
  if (!user)
    return (
      <AuthScreen icon={Users} title="You are invited" description="Use the email address the invitation was sent to.">
        <div className="flex flex-col gap-2">
          <Button size="lg" onClick={() => openFresh(`/sign-up?next=${encodeURIComponent(here)}`)}>Create an account</Button>
          <Button size="lg" variant="outline" onClick={() => openFresh(`/sign-in?next=${encodeURIComponent(here)}`)}>
            I have an account
          </Button>
        </div>
      </AuthScreen>
    );
  if (invitation.error || !id)
    return (
      <AuthScreen
        icon={Link2Off}
        title="This invitation does not work"
        description={`It may have expired, been used already, or been sent to another address. You are signed in as ${user.email}.`}
        footer={<TextLink href="/dashboard">Go to the dashboard</TextLink>}
      >
        <Button size="lg" variant="outline" className="w-full" onClick={() => void signOut(`/sign-in?next=${encodeURIComponent(here)}`)}>
          Sign in with another account
        </Button>
      </AuthScreen>
    );
  if (!invitation.data) return <AuthPanel><LoadingState rows={2} /></AuthPanel>;
  return (
    <AuthScreen icon={Users} title={`Join ${invitation.data.organizationName}`} description={`${invitation.data.inviterEmail} invited you as ${invitation.data.role === "member" ? "a member" : `an ${invitation.data.role}`}.`}>
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={busy} onClick={() => void answer("accept")}>
          {busy && <Spinner />}
          Accept invitation
        </Button>
        <Button size="lg" variant="ghost" disabled={busy} onClick={() => void answer("reject")}>
          Decline
        </Button>
      </div>
    </AuthScreen>
  );
}
