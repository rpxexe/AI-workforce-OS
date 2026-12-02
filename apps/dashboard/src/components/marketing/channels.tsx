import { ChannelSteps } from "@/components/marketing/channel-steps";
import { SectionLabel } from "@/components/marketing/section-label";

export function Channels() {
  return (
    <section id="channels" className="scroll-mt-20">
      <div className="mx-auto max-w-6xl px-4 py-24">
        <ChannelSteps
          heading={
            <div className="flex flex-col gap-3">
              <SectionLabel n={1}>Channels</SectionLabel>
              <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">One employee. Every channel. One memory.</h2>
              <p className="text-muted-foreground text-pretty">
                A customer who called on Monday and writes on WhatsApp on Friday talks to the same employee, and it remembers them.
              </p>
            </div>
          }
        />
      </div>
    </section>
  );
}
