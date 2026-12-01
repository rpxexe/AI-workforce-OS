"use client";

// Phase 19: pieces shared by the platform sign-in, enrollment and account pages.
import { Check, Copy, Download, Eye, EyeOff, KeyRound, LockKeyhole, type LucideIcon } from "lucide-react";
import { Fragment, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

/**
 * The 6-digit authenticator code, in two groups of three like most authenticator apps show it. `center` centres the slots
 * (InputOTP wraps them in its own flex box, so centring the field around it does not); `autoFocus` only on a screen that is just this.
 */
export function CodeInput({
  id,
  value,
  onChange,
  onComplete,
  disabled,
  center = false,
  autoFocus = false,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  disabled?: boolean;
  center?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <InputOTP
      id={id}
      maxLength={6}
      pattern="^\d*$"
      inputMode="numeric"
      autoComplete="one-time-code"
      value={value}
      onChange={onChange}
      onComplete={onComplete}
      disabled={disabled}
      autoFocus={autoFocus}
      containerClassName={center ? "justify-center" : undefined}
    >
      {[0, 3].map((start) => (
        <Fragment key={start}>
          {start > 0 && <InputOTPSeparator />}
          <InputOTPGroup className="*:data-[slot=input-otp-slot]:size-11 *:data-[slot=input-otp-slot]:text-lg">
            {[start, start + 1, start + 2].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </Fragment>
      ))}
    </InputOTP>
  );
}

/** A rough strength hint: length first (12 is the minimum), then variety. The server's rules decide. */
export function passwordStrength(password: string) {
  if (!password) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (password.length < 12) return 1;
  return Math.min(4, 1 + Math.floor(password.length / 16) + (kinds >= 3 ? 1 : 0) + (kinds === 4 ? 1 : 0));
}
const STRENGTH = ["", "Too short", "Fair", "Good", "Strong"];

/** The strength bar under a new-password field. */
export function PasswordStrength({ password }: { password: string }) {
  const score = passwordStrength(password);
  // Hidden until something is typed: an empty bar reads as a broken control.
  if (!password) return null;
  return (
    <div className="flex items-center gap-3">
      <Progress
        value={score * 25}
        aria-label="Password strength"
        className={cn("h-1.5", score <= 1 ? "*:data-[slot=progress-indicator]:bg-destructive" : score === 2 ? "*:data-[slot=progress-indicator]:bg-warning" : "*:data-[slot=progress-indicator]:bg-success")}
      />
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{STRENGTH[score]}</span>
    </div>
  );
}

/** A password field with a lock icon and an eye button that shows or hides what was typed. */
export function PasswordInput({ icon: Icon = LockKeyhole, ...props }: Omit<ComponentProps<typeof InputGroupInput>, "type"> & { icon?: LucideIcon }) {
  const [shown, setShown] = useState(false);
  return (
    <InputGroup>
      <InputGroupAddon>
        <Icon aria-hidden />
      </InputGroupAddon>
      <InputGroupInput type={shown ? "text" : "password"} {...props} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

/** Title block for the sign-in and setup screens: an icon tile, the title and what to do. */
export function AuthHeader({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {/* Dropped on short screens (laptops), where every line counts against scrolling. */}
      <span className="flex size-10 items-center justify-center rounded-lg border bg-muted text-foreground [@media(max-height:800px)]:hidden">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

/** Where the person is in a short flow: numbered steps, done ones ticked, the current one highlighted. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-center gap-2 text-xs" aria-label={`Step ${current + 1} of ${steps.length}`}>
      {steps.map((label, i) => (
        <li key={label} className="flex min-w-0 flex-1 items-center gap-2" aria-current={i === current ? "step" : undefined}>
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.65rem] font-semibold tabular-nums",
              i < current && "border-primary bg-primary text-primary-foreground",
              i === current && "border-primary text-primary",
              i > current && "text-muted-foreground",
            )}
          >
            {i < current ? <Check className="size-3" aria-hidden /> : i + 1}
          </span>
          <span className={cn("truncate", i === current ? "font-medium text-foreground" : "text-muted-foreground")}>{label}</span>
          {i < steps.length - 1 && <span className="h-px min-w-3 flex-1 bg-border" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

/** Recovery codes, shown once: Copy, Download .txt, and a required "I saved these codes" before `onDone` can run. */
export function RecoveryCodes({ codes, doneLabel, onDone }: { codes: string[]; doneLabel: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = codes.join("\n");
  const copy = () => navigator.clipboard.writeText(text).then(() => toast.success("Recovery codes copied"));
  const download = () => {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "platform-recovery-codes.txt" });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    // Compact on purpose: the whole step has to fit a laptop screen without scrolling.
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border bg-muted/50">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
          <span className="text-xs text-muted-foreground">Shown only now</span>
          <span className="flex gap-1">
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={copy}>
              <Copy aria-hidden /> Copy
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={download}>
              <Download aria-hidden /> .txt
            </Button>
          </span>
        </div>
        <ol className="grid grid-cols-2 gap-x-4 gap-y-1 px-4 py-3 font-mono text-sm" aria-label="Recovery codes">
          {codes.map((c, i) => (
            <li key={c} className="flex gap-2">
              <span className="w-4 text-right text-muted-foreground tabular-nums select-none">{i + 1}</span>
              <span className="select-all">{c}</span>
            </li>
          ))}
        </ol>
      </div>
      <p className="flex gap-2 text-xs text-muted-foreground">
        <KeyRound className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Each code works once. Lose these and your authenticator, and another platform admin must reset your 2FA.
      </p>
      <Field orientation="horizontal">
        <Checkbox id="saved-codes" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
        <FieldLabel htmlFor="saved-codes">I saved these codes</FieldLabel>
      </Field>
      <Button className="w-full" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </Button>
    </div>
  );
}

/** sessionStorage key: the 5-minute login challenge, handed from /platform/login to /platform/login/verify in this tab only. */
export const CHALLENGE_KEY = "platform-login";

/** Only a path inside the platform area is a valid return path (no open redirect). */
export const safeNext = (next: string | null) => (next && next.startsWith("/platform/") && !next.startsWith("//") ? next : "/platform");
