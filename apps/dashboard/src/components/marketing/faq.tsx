import { MarginLayout, SectionHeading } from "@/components/marketing/section-heading";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

const FAQS: { q: string; a: string }[] = [
  {
    q: "What is an AI employee?",
    a: "An assistant you set up once with instructions, your knowledge and the tools it may use. It then answers phone calls, WhatsApp, web chat and email for your business, and remembers each customer across all of them.",
  },
  {
    q: "Do I need to write code?",
    a: "No. You build employees, follow-up journeys and tools from the dashboard. Developers can also use the REST API, webhooks, TypeScript and Python SDKs and an MCP server to put employees inside their own product.",
  },
  {
    q: "How much does it cost?",
    a: "With Pay as you go there is no monthly fee: you add money and pay for what you use. Monthly plans add higher limits. AI, voice minutes, SMS and email are charged by usage on every plan. Every plan has every channel and feature.",
  },
  {
    q: "Can I use my own phone number or WhatsApp account?",
    a: "Yes. We can provide a number, or you can connect your own Twilio, Telnyx, Plivo, Exotel or SignalWire account. WhatsApp runs on your own business account through Meta, Twilio or Telnyx.",
  },
  {
    q: "What happens when the AI cannot help?",
    a: "It hands the conversation to your team when a customer asks for a person, when it is unsure, or when your rules say the stakes are high. Sidekick drafts the reply for your agent.",
  },
  {
    q: "Which AI models and voices can I use?",
    a: "You choose per employee, from providers such as OpenAI, Anthropic, Groq and Mistral, with voices from Cartesia, PlayHT, Google or Azure and live transcription from AssemblyAI. If one provider fails, it falls back to the next.",
  },
  {
    q: "Which languages does it speak?",
    a: "Choose from 14 languages, including Hindi and Hinglish, and pick a voice for each employee in the language your customers use.",
  },
  {
    q: "How do I know the answers are right?",
    a: "Every answer records the passages it used, so your team can check it, and every conversation is graded for accuracy, tone and policy. You can test a new version before you publish it, and roll back at any time.",
  },
  {
    q: "Is my customers' data safe?",
    a: "Each organization's data is kept apart, provider keys are encrypted and never shown again, webhooks are signed and important actions are logged. You can clear what an employee remembers about any customer.",
  },
];

export function Faq() {
  return (
    <MarginLayout id="faq" heading={<SectionHeading lead="Questions," rest="answered." />}>
      <Accordion type="single" collapsible className="border-t">
        {FAQS.map((f) => (
          <AccordionItem key={f.q} value={f.q} className="last:border-b">
            <AccordionTrigger className="py-6 text-lg font-semibold tracking-tight hover:no-underline">{f.q}</AccordionTrigger>
            <AccordionContent className="max-w-prose pb-6 text-base text-pretty text-muted-foreground">{f.a}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </MarginLayout>
  );
}
