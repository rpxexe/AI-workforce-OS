import { cn } from "@/lib/utils";

/** The landing page's two-sentence headline ("One employee." / "Every channel."), each sentence on its own line, with an optional line under it. */
export function SectionHeading({ lead, rest, text, className }: { lead: string; rest?: string; text?: string; className?: string }) {
  return (
    <div className={cn("flex max-w-2xl flex-col gap-4", className)}>
      <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
        {lead}
        {rest && <span className="block">{rest}</span>}
      </h2>
      {text && <p className="max-w-prose text-muted-foreground text-pretty">{text}</p>}
    </div>
  );
}

/** Heading in a narrow left column that stays in view while the list beside it scrolls (lg and up). */
export function MarginLayout({ id, heading, children }: { id: string; heading: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div className="lg:sticky lg:top-28 lg:self-start">{heading}</div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}
