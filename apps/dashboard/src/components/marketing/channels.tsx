import { ChannelCard } from "@/components/marketing/channel-card";
import { CHANNELS } from "@/components/marketing/channel-list";
import { ChannelsPin } from "@/components/marketing/channels-pin";

export function Channels() {
  return (
    <section id="channels" className="scroll-mt-20 border-b">
      <ChannelsPin className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 md:min-h-svh md:grid-cols-2 [&>*]:min-w-0">
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <p className="font-mono text-sm text-muted-foreground">Channels</p>
            <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">One employee. Every channel. One memory.</h2>
            <p className="text-muted-foreground text-pretty">
              A customer who called on Monday and writes on WhatsApp on Friday talks to the same employee, and it remembers them.
            </p>
          </div>
          <ol className="flex flex-col gap-5">
            {CHANNELS.map((c) => (
              <li key={c.id} data-step className="flex gap-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted">
                  <c.icon className="size-4" />
                </span>
                <div>
                  <h3 className="font-medium">{c.name}</h3>
                  <p className="text-sm text-muted-foreground">{c.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        {/* Mock conversations: decorative, desktop only (the list above carries the content). */}
        <div className="hidden gap-4 md:grid">
          {CHANNELS.map((c) => (
            <div key={c.id} data-panel>
              <ChannelCard channel={c} />
            </div>
          ))}
        </div>
      </ChannelsPin>
    </section>
  );
}
