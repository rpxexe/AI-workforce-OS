import { AudioLines, Brain, CalendarDays, Database, HardDrive, Mail, MessageCircle, Phone, Webhook, type LucideIcon } from "lucide-react";
import { MarginLayout, SectionHeading } from "@/components/marketing/section-heading";

// Only providers the product has adapters for (docs/STATUS.md, Phase 14 and the 2026-12-04 integrations).
const GROUPS: { icon: LucideIcon; title: string; text: string; names: string[] }[] = [
  { icon: Phone, title: "Phone numbers", text: "We can provide a number, or connect your own carrier account.", names: ["Twilio", "Telnyx", "Plivo", "Exotel", "SignalWire"] },
  { icon: MessageCircle, title: "WhatsApp", text: "Your own business number, with approved templates.", names: ["Meta", "Twilio", "Telnyx"] },
  { icon: Database, title: "CRM", text: "New leads and conversation notes land in your CRM.", names: ["HubSpot", "Salesforce", "Zoho Bigin", "Instantly"] },
  { icon: Brain, title: "AI models", text: "Pick the model per employee, with automatic fallback.", names: ["OpenAI", "Anthropic", "Groq", "Mistral", "DeepSeek", "xAI"] },
  { icon: AudioLines, title: "Speech", text: "Voices from Cartesia, PlayHT, Google or Azure; live transcription from AssemblyAI.", names: [] },
  { icon: Mail, title: "Email", text: "Send from your own domain and provider.", names: ["Resend", "SendGrid", "Amazon SES", "SMTP"] },
  { icon: HardDrive, title: "Storage", text: "Keep knowledge files in your own bucket.", names: ["Amazon S3", "Cloudflare R2", "Google Cloud", "Azure Blob"] },
  { icon: CalendarDays, title: "Calendar", text: "A calendar built into Avoxbot that your employees book into.", names: [] },
  { icon: Webhook, title: "Your systems", text: "Call your APIs from a conversation and get signed webhooks back.", names: ["REST API", "Webhooks", "TypeScript SDK (coming to npm)"] },
];

export function Integrations() {
  return (
    <MarginLayout
      id="integrations"
      heading={<SectionHeading lead="Works with the tools" rest="you already use." text="Bring your own accounts and keys, or start on ours and switch later." />}
    >
      <dl className="border-t">
        {GROUPS.map((g) => (
          <div key={g.title} className="grid gap-x-6 gap-y-2 border-b py-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <dt className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
              <g.icon className="size-4 text-muted-foreground" />
              {g.title}
            </dt>
            <dd className="flex flex-col gap-1.5">
              <span className="text-pretty text-muted-foreground">{g.text}</span>
              {g.names.length > 0 && <span className="text-pretty">{g.names.join(", ")}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </MarginLayout>
  );
}
