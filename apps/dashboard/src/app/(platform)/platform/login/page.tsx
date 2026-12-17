"use client";

// Phase 19: platform sign-in, step 1 (email and password), separate from customer sign-in. Step 2 is /platform/login/verify.
import { ArrowRight, LockKeyhole, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthHeader, CHALLENGE_KEY, PasswordInput, Steps } from "@/components/platform/auth-parts";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { useApi } from "@/lib/api";

export default function PlatformLoginPage() {
  const api = useApi();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { challenge } = await api<{ challenge: string }>("/platform/auth/login", { method: "POST", body: { email, password } });
      try {
        sessionStorage.setItem(CHALLENGE_KEY, challenge);
      } catch {
        // storage blocked: the verify page sends the admin back here
      }
      router.push(`/platform/login/verify${window.location.search}`);
    } catch {
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Steps steps={["Password", "Authenticator"]} current={0} />
      <AuthHeader icon={LockKeyhole} title="Sign in to the platform" description="Use your platform admin account. Organization accounts do not work here." />
      <form onSubmit={submit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <Mail aria-hidden />
              </InputGroupAddon>
              <InputGroupInput id="email" type="email" autoComplete="username" autoFocus required placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </InputGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? <Spinner /> : null}
            Continue
            {!busy && <ArrowRight aria-hidden />}
          </Button>
        </FieldGroup>
      </form>
      <p className="text-xs text-muted-foreground">Next you enter the code from your authenticator app. Forgot your password? Ask another platform admin to reset your account.</p>
    </div>
  );
}
