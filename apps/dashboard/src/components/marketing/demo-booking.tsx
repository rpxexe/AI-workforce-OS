"use client";

// The Book a demo booker on /demo, in three steps: pick a time (in the visitor's own zone), your details, booked.
// Sized to fit one screen beside the page's intro: the times are a fixed grid (a day has at most 16), never a scroll box.
// No account: the API checks the slot is still free and emails the team and the visitor.
import {
  DEMO_SLOT_MINUTES,
  DEMO_TEAM_SIZES,
  DEMO_USE_CASE_MAX,
  demoRequestSchemaFor,
  type ApiError,
  type DemoBooked,
  type DemoSlots,
} from "@workforce/shared";
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  CircleAlert,
  Video,
} from "lucide-react";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ErrorState } from "@/components/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const API = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/+$/, "");
const STEPS = ["Pick a time", "Your details", "Booked"] as const;
const EASE = [0.22, 1, 0.36, 1] as const;
type Half = "morning" | "afternoon";
const HALVES: [Half, string][] = [
  ["morning", "Morning"],
  ["afternoon", "Afternoon"],
];

const TEXT_FIELDS = ["name", "email", "company", "phone"] as const;
type Details = Record<
  (typeof TEXT_FIELDS)[number] | "teamSize" | "useCase" | "website",
  string
>;
const EMPTY: Details = {
  name: "",
  email: "",
  company: "",
  phone: "",
  teamSize: "",
  useCase: "",
  website: "",
};
const LABEL: Record<
  (typeof TEXT_FIELDS)[number],
  { label: string; type: string; auto: string; max: number; optional?: boolean }
> = {
  name: { label: "Full name", type: "text", auto: "name", max: 120 },
  email: { label: "Work email", type: "email", auto: "email", max: 200 },
  company: { label: "Company", type: "text", auto: "organization", max: 160 },
  phone: { label: "Phone", type: "tel", auto: "tel", max: 25, optional: true },
};

/** The visitor's calendar day of an instant, as YYYY-MM-DD (en-CA formats it that way). */
const dayKey = (d: Date) => d.toLocaleDateString("en-CA");
const timeLabel = (iso: string, h12: boolean) =>
  new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    hour12: h12,
  });
const dayLabel = (d: Date) =>
  d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
const shortDay = (d: Date) =>
  d.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
/** "20261209T043000Z", the form Google Calendar links take. */
const gcalTime = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
const gcalLink = (iso: string, meetingUrl: string | null) => {
  const start = new Date(iso);
  const end = new Date(start.getTime() + DEMO_SLOT_MINUTES * 60_000);
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: "Avoxbot demo",
    dates: `${gcalTime(start)}/${gcalTime(end)}`,
    details: meetingUrl
      ? `Join with Google Meet: ${meetingUrl}`
      : "Avoxbot product demo.",
    ...(meetingUrl ? { location: meetingUrl } : {}),
  });
  return `https://calendar.google.com/calendar/render?${q}`;
};

const fetchSlots = async (): Promise<DemoSlots> => {
  const res = await fetch(`${API}/demo/slots`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as DemoSlots;
};

/** Each step slides in from the side the visitor is moving to. */
const slide = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 28 }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: dir * -28 }),
};

export function DemoBooking() {
  const timezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    [],
  );
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [day, setDay] = useState<Date | undefined>();
  const [startsAt, setStartsAt] = useState("");
  const [h12, setH12] = useState(true);
  const [details, setDetails] = useState<Details>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [meetingUrl, setMeetingUrl] = useState<string | null>(null);
  // The API says whether personal mailboxes (Gmail, Yahoo…) are refused, so the form and the API check the same rules.
  const [workEmailOnly, setWorkEmailOnly] = useState(false);
  const schema = useMemo(
    () => demoRequestSchemaFor({ workEmailOnly }),
    [workEmailOnly],
  );

  useEffect(() => {
    let live = true;
    fetchSlots()
      .then((data) => {
        if (!live) return;
        setLoadError(null);
        setSlots(data.slots);
        setWorkEmailOnly(data.workEmailOnly);
        setDay(
          (current) =>
            current ?? (data.slots[0] ? new Date(data.slots[0]) : undefined),
        );
      })
      .catch(
        () =>
          live &&
          setLoadError(
            "The free times did not load. Check your connection and try again.",
          ),
      );
    return () => {
      live = false;
    };
  }, [reloads]);
  const reload = () => setReloads((n) => n + 1);

  const go = (next: number) => {
    setDir(next > step ? 1 : -1);
    setStep(next);
  };

  const byDay = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of slots ?? [])
      map.set(dayKey(new Date(s)), [
        ...(map.get(dayKey(new Date(s))) ?? []),
        s,
      ]);
    return map;
  }, [slots]);
  const dayTimes = day ? (byDay.get(dayKey(day)) ?? []) : [];
  /** The first problem with each field, or none. */
  const problems = (values: Details) => {
    const r = schema.safeParse({
      ...values,
      teamSize: values.teamSize || undefined,
      startsAt,
      timezone,
    });
    const out: Record<string, string> = {};
    if (!r.success)
      for (const i of r.error.issues) out[String(i.path[0])] ??= i.message;
    return out;
  };
  /** Checks one field: on leaving it, and while typing once it showed an error (so the message clears as soon as it is fixed). */
  const check = (key: keyof Details, values: Details) =>
    setErrors((current) => {
      const { [key]: _cleared, ...rest } = current; // eslint-disable-line @typescript-eslint/no-unused-vars
      const message = problems(values)[key];
      return message ? { ...rest, [key]: message } : rest;
    });
  const set = (key: keyof Details) => (value: string) => {
    const next = { ...details, [key]: value };
    setDetails(next);
    if (errors[key] || key === "teamSize") check(key, next);
  };
  const blur = (key: keyof Details) => () => {
    if (details[key] || errors[key]) check(key, details);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = schema.safeParse({
      ...details,
      teamSize: details.teamSize || undefined,
      startsAt,
      timezone,
    });
    if (!parsed.success) {
      const found = problems(details);
      setErrors(found);
      // Take the visitor to the first field to fix.
      const first = [...TEXT_FIELDS, "teamSize", "useCase"].find(
        (k) => found[k],
      );
      document
        .querySelector<HTMLElement>(
          first === "teamSize"
            ? "#demo-team-size-group button"
            : `#demo-${first === "useCase" ? "use-case" : first}`,
        )
        ?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const res = await fetch(`${API}/demo/requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (res.ok) {
        setMeetingUrl(((await res.json()) as DemoBooked).meetingUrl);
        return go(2);
      }
      const body = (await res.json().catch(() => ({
        error: "The booking did not go through. Try again.",
      }))) as ApiError;
      if (res.status === 409 || (res.status === 400 && !body.issues)) {
        // The time went meanwhile: back to the times, with what is still free.
        setStartsAt("");
        reload();
        go(0);
      }
      setFormError(body.error);
    } catch {
      setFormError(
        "The booking did not reach us. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex flex-col overflow-hidden rounded-2xl border bg-card">
        <header className="flex flex-col gap-3 border-b px-5 pt-4 pb-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm">
              <span className="text-muted-foreground">
                Step {step + 1} of {STEPS.length}
              </span>{" "}
              <span className="font-medium">{STEPS[step]}</span>
            </p>
            <AnimatePresence>
              {startsAt && step === 1 && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.2 }}
                >
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full tabular-nums"
                    onClick={() => go(0)}
                    aria-label="Change the time"
                  >
                    {shortDay(new Date(startsAt))}, {timeLabel(startsAt, h12)}
                    <span className="text-muted-foreground">Change</span>
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <StepWave step={step} />
        </header>

        <div className="relative overflow-hidden">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.div
              key={step}
              custom={dir}
              variants={slide}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.3, ease: EASE }}
              className="p-5 sm:p-6"
            >
              {step === 0 && (
                <TimeStep
                  slots={slots}
                  loadError={loadError}
                  onRetry={reload}
                  byDay={byDay}
                  day={day}
                  onDay={(d) => {
                    setDay(d);
                    setStartsAt("");
                  }}
                  times={dayTimes}
                  startsAt={startsAt}
                  onPick={setStartsAt}
                  onNext={() => {
                    setFormError(null);
                    go(1);
                  }}
                  h12={h12}
                  onH12={setH12}
                  timezone={timezone}
                  formError={formError}
                />
              )}
              {step === 1 && (
                <form
                  onSubmit={submit}
                  noValidate
                  className="flex flex-col gap-4"
                >
                  <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                    {TEXT_FIELDS.map((key, i) => (
                      <Field
                        key={key}
                        data-invalid={Boolean(errors[key])}
                        className="gap-1.5"
                      >
                        <FieldLabel htmlFor={`demo-${key}`}>
                          {key === "email" && !workEmailOnly
                            ? "Email"
                            : LABEL[key].label}
                          {LABEL[key].optional && (
                            <span className="font-normal text-muted-foreground">
                              (optional)
                            </span>
                          )}
                        </FieldLabel>
                        <Input
                          id={`demo-${key}`}
                          type={LABEL[key].type}
                          autoComplete={LABEL[key].auto}
                          value={details[key]}
                          onChange={(e) => set(key)(e.target.value)}
                          onBlur={blur(key)}
                          aria-invalid={Boolean(errors[key])}
                          aria-describedby={
                            errors[key] ? `demo-${key}-error` : undefined
                          }
                          maxLength={LABEL[key].max}
                          required={!LABEL[key].optional}
                          autoFocus={i === 0}
                        />
                        {errors[key] && (
                          <FieldError id={`demo-${key}-error`}>
                            {errors[key]}
                          </FieldError>
                        )}
                      </Field>
                    ))}
                    <Field
                      data-invalid={Boolean(errors.teamSize)}
                      className="gap-1.5 sm:col-span-2"
                    >
                      <FieldLabel id="demo-team-size">
                        People on your team
                      </FieldLabel>
                      <ToggleGroup
                        type="single"
                        variant="outline"
                        id="demo-team-size-group"
                        value={details.teamSize}
                        onValueChange={set("teamSize")}
                        aria-labelledby="demo-team-size"
                        aria-invalid={Boolean(errors.teamSize)}
                        className="w-full"
                      >
                        {DEMO_TEAM_SIZES.map((s) => (
                          <ToggleGroupItem
                            key={s}
                            value={s}
                            className="flex-1 tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background"
                          >
                            {s}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                      {errors.teamSize && (
                        <FieldError>{errors.teamSize}</FieldError>
                      )}
                    </Field>
                    <Field
                      data-invalid={Boolean(errors.useCase)}
                      className="gap-1.5 sm:col-span-2"
                    >
                      <FieldLabel htmlFor="demo-use-case">
                        What should the AI employee handle?{" "}
                        <span className="font-normal text-muted-foreground">
                          (optional)
                        </span>
                      </FieldLabel>
                      <Textarea
                        id="demo-use-case"
                        rows={2}
                        className="min-h-0 resize-none"
                        value={details.useCase}
                        onChange={(e) => set("useCase")(e.target.value)}
                        onBlur={blur("useCase")}
                        aria-invalid={Boolean(errors.useCase)}
                        placeholder="For example: answer inbound sales calls and follow up on WhatsApp"
                      />
                      {errors.useCase ? (
                        <FieldError>{errors.useCase}</FieldError>
                      ) : (
                        details.useCase.length > DEMO_USE_CASE_MAX * 0.8 && (
                          <span className="text-right text-xs text-muted-foreground tabular-nums">
                            {details.useCase.length}/{DEMO_USE_CASE_MAX}
                          </span>
                        )
                      )}
                    </Field>
                  </div>
                  {/* Honeypot: hidden from people and screen readers, filled by bots. */}
                  <Input
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden
                    className="sr-only"
                    value={details.website}
                    onChange={(e) => set("website")(e.target.value)}
                  />
                  {formError && (
                    <Alert variant="destructive">
                      <CircleAlert />
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  )}
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => go(0)}
                    >
                      <ArrowLeft /> Back
                    </Button>
                    <Button
                      type="submit"
                      className="rounded-full"
                      disabled={busy}
                    >
                      {busy && <Spinner />} Book the demo
                    </Button>
                  </div>
                </form>
              )}
              {step === 2 && (
                <Booked
                  startsAt={startsAt}
                  email={details.email}
                  name={details.name}
                  h12={h12}
                  meetingUrl={meetingUrl}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}

// A recorded voice's shape: the progress bar is the brand's waveform, filling left to right as the visitor moves on.
const WAVE = [
  28, 46, 62, 38, 74, 92, 58, 40, 66, 100, 72, 48, 30, 54, 82, 64, 44, 70, 96,
  60, 36, 52, 78, 90, 56, 34, 48, 68, 86, 62, 42, 58, 76, 50, 32, 44,
];

/** Step progress drawn as a waveform: bars up to the current step are ink, the rest wait in muted grey. */
function StepWave({ step }: { step: number }) {
  const filled = Math.round(((step + 1) / STEPS.length) * WAVE.length);
  return (
    <div
      className="flex h-7 items-center justify-between"
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={STEPS.length}
      aria-valuenow={step + 1}
      aria-label="Booking progress"
    >
      {WAVE.map((h, i) => (
        <motion.span
          key={i}
          className="w-[3px] shrink-0 rounded-full"
          style={{ height: `${h}%` }}
          initial={false}
          animate={{
            backgroundColor: i < filled ? "var(--foreground)" : "var(--border)",
            scaleY: i < filled ? 1 : 0.55,
          }}
          transition={{
            duration: 0.35,
            delay: Math.abs(i - filled) * 0.012,
            ease: EASE,
          }}
        />
      ))}
    </div>
  );
}

function TimeStep(p: {
  slots: string[] | null;
  loadError: string | null;
  onRetry: () => void;
  byDay: Map<string, string[]>;
  day: Date | undefined;
  onDay: (d: Date | undefined) => void;
  times: string[];
  startsAt: string;
  onPick: (s: string) => void;
  onNext: () => void;
  h12: boolean;
  onH12: (v: boolean) => void;
  timezone: string;
  formError: string | null;
}) {
  // Split at noon in the visitor's own time, so a full day is two short rows instead of one tall grid.
  const [half, setHalf] = useState<Half>("morning");
  const halves: Record<Half, string[]> = { morning: [], afternoon: [] };
  for (const s of p.times)
    halves[new Date(s).getHours() < 12 ? "morning" : "afternoon"].push(s);
  // The picked time's half wins; else the chosen half, unless it is empty that day.
  const picked =
    p.startsAt && p.times.includes(p.startsAt)
      ? new Date(p.startsAt).getHours() < 12
        ? "morning"
        : "afternoon"
      : null;
  const shown: Half =
    picked ??
    (halves[half].length ? half : half === "morning" ? "afternoon" : "morning");
  if (p.loadError)
    return <ErrorState message={p.loadError} onRetry={p.onRetry} />;
  if (p.slots && !p.slots.length)
    return (
      <Alert>
        <CircleAlert />
        <AlertDescription>
          Every time in the next two weeks is taken. New times open each day, so
          check back tomorrow.
        </AlertDescription>
      </Alert>
    );
  return (
    <div className="flex flex-col gap-4">
      {p.formError && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>{p.formError}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
        {p.slots ? (
          <Calendar
            mode="single"
            selected={p.day}
            onSelect={(d) => d && p.onDay(d)}
            disabled={(d) => !p.byDay.has(dayKey(d))}
            startMonth={new Date(p.slots[0]!)}
            endMonth={new Date(p.slots.at(-1)!)}
            className="mx-auto bg-transparent p-0 [--cell-size:--spacing(9)] [&_[data-selected-single=true]]:bg-foreground! [&_[data-selected-single=true]]:text-background!"
          />
        ) : (
          <Skeleton className="mx-auto h-72 w-64 rounded-xl" />
        )}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">
              {p.day ? dayLabel(p.day) : "Pick a day"}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={p.h12 ? "12" : "24"}
              onValueChange={(v) => v && p.onH12(v === "12")}
              aria-label="Clock format"
            >
              <ToggleGroupItem
                value="12"
                className="data-[state=on]:bg-foreground data-[state=on]:text-background"
              >
                12h
              </ToggleGroupItem>
              <ToggleGroupItem
                value="24"
                className="data-[state=on]:bg-foreground data-[state=on]:text-background"
              >
                24h
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {!p.slots ? (
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 12 }, (_, i) => (
                <Skeleton key={i} className="h-8 rounded-md" />
              ))}
            </div>
          ) : !p.times.length ? (
            <p className="py-6 text-sm text-muted-foreground">
              No free times on this day. Pick another one.
            </p>
          ) : (
            <>
              <ToggleGroup
                type="single"
                variant="outline"
                value={shown}
                onValueChange={(v) => {
                  if (!v) return;
                  setHalf(v as Half);
                  if (picked && picked !== v) p.onPick("");
                }}
                aria-label="Part of the day"
                className="w-full"
              >
                {HALVES.map(([value, label]) => (
                  <ToggleGroupItem
                    key={value}
                    value={value}
                    disabled={!halves[value].length}
                    className="flex-1 gap-1.5 data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {label}
                    <span className="text-xs tabular-nums opacity-60">
                      {halves[value].length}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <ToggleGroup
                key={`${p.day ? dayKey(p.day) : "none"}-${shown}`}
                type="single"
                variant="outline"
                spacing={2}
                value={p.startsAt}
                onValueChange={(v) => v && p.onPick(v)}
                aria-label="Start time"
                className="grid w-full grid-cols-3"
              >
                {halves[shown].map((s, i) => (
                  <motion.div
                    key={s}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.015, duration: 0.2 }}
                  >
                    <ToggleGroupItem
                      value={s}
                      size="sm"
                      className="w-full text-[13px] tabular-nums transition-colors hover:border-foreground/40 data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-background"
                    >
                      {timeLabel(s, p.h12)}
                    </ToggleGroupItem>
                  </motion.div>
                ))}
              </ToggleGroup>
            </>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs text-muted-foreground">
              Times in {p.timezone.replaceAll("_", " ")}
            </span>
            <Button
              className="rounded-full"
              disabled={!p.startsAt}
              onClick={p.onNext}
            >
              Continue <ArrowRight />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The confirmation: a check that draws itself, the time, and a calendar link. */
function Booked({
  startsAt,
  email,
  name,
  h12,
  meetingUrl,
}: {
  startsAt: string;
  email: string;
  name: string;
  h12: boolean;
  meetingUrl: string | null;
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center gap-5 py-4 text-center">
      <svg
        viewBox="0 0 52 52"
        className="size-14 text-success"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <motion.circle
          cx="26"
          cy="26"
          r="24"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.5, ease: "easeInOut" }}
        />
        <motion.path
          d="M16 27l6.5 6.5L37 19"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ delay: 0.45, duration: 0.35, ease: "easeOut" }}
        />
      </svg>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.6, duration: 0.35, ease: EASE }}
        className="flex max-w-md flex-col gap-2"
      >
        <h2 className="text-2xl font-semibold tracking-tight">
          Your demo is booked{name ? `, ${name.split(" ")[0]}` : ""}
        </h2>
        <p className="text-muted-foreground text-pretty">
          {dayLabel(new Date(startsAt))} at {timeLabel(startsAt, h12)}. The
          confirmation{meetingUrl ? " with your Google Meet link" : ""} is on
          its way to{" "}
          <span className="font-medium text-foreground">{email}</span>.
        </p>
      </motion.div>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.8, duration: 0.3 }}
        className="flex flex-wrap justify-center gap-3"
      >
        <Button className="rounded-full" asChild>
          <a
            href={gcalLink(startsAt, meetingUrl)}
            target="_blank"
            rel="noreferrer"
          >
            <CalendarPlus /> Add to Google Calendar
          </a>
        </Button>
        {meetingUrl ? (
          <Button variant="outline" className="rounded-full" asChild>
            <a href={meetingUrl} target="_blank" rel="noreferrer">
              <Video /> Google Meet link
            </a>
          </Button>
        ) : (
          <Button variant="ghost" className="rounded-full" asChild>
            <Link href="/use-cases">See use cases</Link>
          </Button>
        )}
      </motion.div>
    </div>
  );
}
