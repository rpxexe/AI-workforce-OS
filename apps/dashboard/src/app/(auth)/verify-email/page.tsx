"use client";

// Where the link in a confirmation email ends: signed in and sent on, or told why the link did not work.
import { useSearchParams } from "next/navigation";
import { AuthCard, TextLink, useLeaveWhenSignedIn, useNext } from "@/components/auth/parts";
import { LoadingState } from "@/components/states";
import { useAuth } from "@/lib/auth-client";

export default function VerifyEmailPage() {
  const { next, query } = useNext();
  const { isLoaded, userId } = useAuth();
  const failed = useSearchParams().has("error");
  useLeaveWhenSignedIn(next);
  if (!isLoaded || userId) return <LoadingState rows={2} />;
  return failed ? (
    <AuthCard title="This link no longer works" description="It may be older than 1 hour. Sign in with your email and password, and we send you a new one." footer={<TextLink href={`/sign-in${query}`}>Sign in</TextLink>} />
  ) : (
    <AuthCard title="Email confirmed" description="You can sign in now." footer={<TextLink href={`/sign-in${query}`}>Sign in</TextLink>} />
  );
}
