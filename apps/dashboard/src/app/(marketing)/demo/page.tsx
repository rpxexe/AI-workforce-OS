import { Clock, Globe, Video } from "lucide-react";
import type { Metadata } from "next";
import { DemoBooking } from "@/components/marketing/demo-booking";

export const metadata: Metadata = {
  title: "Book a demo · Avoxbot",
  description: "See an AI employee handle your calls, WhatsApp and web chat. Pick a time and we will walk you through Avoxbot.",
  alternates: { canonical: "/demo" },
};

// What the 30 minutes are spent on, in order.
const AGENDA = [
  ["Your use case, live", "We set up an AI employee for a job your team does today and call or chat with it."],
  ["Handoff and journeys", "When it passes a conversation to your team, and how follow-ups run."],
  ["Your tools", "Calendar, CRM, telephony and WhatsApp: what connects and how."],
  ["Pricing and security", "The plan that fits your volume, and how customer data is handled."],
] as const;

const FACTS = [
  { icon: Clock, text: "30 minutes" },
  { icon: Video, text: "Video call" },
  { icon: Globe, text: "In your time zone" },
];

/** One screen on desktop: the intro on the left, the booker on the right (the header is 4.75rem tall). */
export default function DemoPage() {
  return (
    <section className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[4.5fr_7.5fr] px-4 py-10 lg:min-h-[calc(100svh-4.75rem)] lg:gap-16 lg:py-6">
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-4">
          <h1 className="text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl lg:text-[2.75rem]">See an AI employee take your calls</h1>
          <p className="max-w-md text-lg text-muted-foreground text-pretty">Book 30 minutes with our team. Bring a real job your team handles; we build it with you on the call.</p>
        </div>
        <ol className="flex max-w-md flex-col gap-3.5">
          {AGENDA.map(([title, text], i) => (
            <li key={title} className="grid grid-cols-[1.5rem_1fr] gap-x-2 text-sm">
              <span className="pt-px text-muted-foreground tabular-nums">{i + 1}.</span>
              <span>
                <span className="font-medium">{title}.</span> <span className="text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ol>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
          {FACTS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-1.5">
              <Icon className="size-4" /> {text}
            </li>
          ))}
        </ul>
      </div>
      <DemoBooking />
    </section>
  );
}
