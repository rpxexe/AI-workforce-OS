"use client";

import { LANGUAGES, type EmployeeDetail } from "@workforce/shared";
import { ChevronDown, Clock, Languages, LifeBuoy, Mail, MessageSquareQuote, Phone, ScrollText, Server, Target, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { EmployeeAvatar } from "./meta";

type Version = EmployeeDetail["versions"][number];

/** A card with an icon beside its title. */
function Section({ icon: Icon, title, description, className, children }: { icon: LucideIcon; title: string; description?: string; className?: string; children: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-md bg-muted text-muted-foreground">
            <Icon className="size-4" aria-hidden />
          </span>
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

/** Long instructions, formatted, folded to a few lines with a fade until opened. */
function Instructions({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 600 || text.split("\n").length > 12;
  if (!long)
    return (
      <div className="rounded-lg border bg-muted/40 p-4">
        <Markdown>{text}</Markdown>
      </div>
    );
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
      <div className={cn("relative overflow-hidden rounded-lg border bg-muted/40 p-4", !open && "max-h-64")}>
        <Markdown>{text}</Markdown>
        {!open && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-card to-transparent" aria-hidden />}
      </div>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="self-start">
          <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden />
          {open ? "Show less" : "Show all instructions"}
        </Button>
      </CollapsibleTrigger>
    </Collapsible>
  );
}

/** One escalation detail: an icon, a label and its value. */
function Detail({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-sm font-medium break-words">{children}</span>
      </div>
    </div>
  );
}

function Escalation({ e }: { e: Version["escalation"] }) {
  const triggers = [
    e.onCustomerRequest && "Customer asks for a person",
    e.onLowConfidence && "Low confidence",
    e.onPolicyRisk && "Policy risk",
    e.onToolFailure && "A tool fails",
    e.afterFailedAttempts > 0 && `${e.afterFailedAttempts} failed attempts`,
    e.highValueKey && `${e.highValueKey} of ${e.highValueMinimum} or more`,
    e.rules.length > 0 && `${e.rules.length} custom ${e.rules.length === 1 ? "condition" : "conditions"}`,
  ].filter((t): t is string => Boolean(t));
  return (
    <Section icon={LifeBuoy} title="Escalation" description="When the employee stops and hands the conversation to your team.">
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className={cn(e.enabled ? "border-success/50 text-success" : "text-muted-foreground")}>
            <span className={cn("size-1.5 rounded-full", e.enabled ? "bg-success" : "bg-muted-foreground/60")} aria-hidden />
            {e.enabled ? "On" : "Off"}
          </Badge>
          <span className="text-sm text-muted-foreground">{e.enabled ? "Handed-off conversations go to the inbox." : "The employee never hands over."}</span>
        </div>
        {e.enabled && (
          <>
            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">Hands over when</span>
              {triggers.length === 0 ? (
                <Empty>No triggers set.</Empty>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {triggers.map((t) => (
                    <Badge key={t} variant="secondary" className="font-normal">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Detail icon={Mail} label="Notifies">
                {e.contactEmail || "Nobody"}
              </Detail>
              <Detail icon={Clock} label="Reminds the team">
                {e.reminderMinutes > 0 ? `After ${e.reminderMinutes} min without a reply` : "Off"}
              </Detail>
              {e.transferNumber && (
                <Detail icon={Phone} label="Transfers calls to">
                  <span className="font-mono">{e.transferNumber}</span>
                </Detail>
              )}
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

/** The employee's setup as people read it: who it is, what it does, how it talks, what it aims for, when it hands over. */
export function EmployeeSetup({ version: v, providers }: { version: Version; providers: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <EmployeeAvatar avatar={v.avatar} className="size-14 rounded-xl" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight">{v.name}</h2>
              <Badge variant="outline" className="font-normal">
                <Languages aria-hidden />
                {LANGUAGES[v.language]}
              </Badge>
              <Badge variant="outline" className="font-normal">
                v{v.number}
              </Badge>
            </div>
            <p className="text-sm font-medium text-muted-foreground">{v.role}</p>
            {v.description ? <p className="max-w-3xl text-sm leading-relaxed">{v.description}</p> : <Empty>No description yet.</Empty>}
          </div>
        </CardContent>
      </Card>

      <Section icon={ScrollText} title="Instructions" description="What the employee is told before every conversation.">
        {v.systemInstructions ? <Instructions text={v.systemInstructions} /> : <Empty>No instructions written yet.</Empty>}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={MessageSquareQuote} title="Personality" description="How it sounds to customers.">
          {v.personality ? (
            <blockquote className="border-l-2 border-primary/60 pl-4 text-sm leading-relaxed whitespace-pre-wrap italic">{v.personality}</blockquote>
          ) : (
            <Empty>No personality described yet.</Empty>
          )}
        </Section>

        <Section icon={Target} title="Goals" description="What it tries to achieve in each conversation.">
          {v.goals.length === 0 ? (
            <Empty>No goals set yet.</Empty>
          ) : (
            <ol className="flex flex-col gap-2">
              {v.goals.map((goal, i) => (
                <li key={i} className="flex items-start gap-3 rounded-lg border p-3 text-sm leading-relaxed">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums">{i + 1}</span>
                  <span className="pt-0.5">{goal}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Escalation e={v.escalation} />

        <Section icon={Server} title="Providers" description="The AI model, speech and email accounts this employee uses instead of the organization's defaults.">
          {providers}
        </Section>
      </div>
    </div>
  );
}
