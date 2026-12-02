import { ArrowUpRight, Braces, KeyRound, Webhook } from "lucide-react";
import { FadeIn } from "@/components/marketing/fade-in";
import { SectionLabel } from "@/components/marketing/section-label";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "@/components/ui/code-block";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// The real SDK calls (packages/sdk). No install line: the SDK is not on npm yet.
const SNIPPETS = [
  {
    id: "stream",
    label: "Stream a reply",
    file: "reply.ts",
    code: `import { createClient } from "@workforce/sdk";

const wf = createClient({ apiKey: process.env.WORKFORCE_API_KEY! });

for await (const event of wf.employees.streamMessage(employeeId, {
  message: "Do you have anything on Saturday?",
  customer: "rahul@example.com",
})) {
  if (event.type === "text") process.stdout.write(event.text);
}`,
  },
  {
    id: "webhook",
    label: "Verify a webhook",
    file: "webhook.ts",
    code: `import { verifyWebhook } from "@workforce/sdk";

export async function POST(req: Request) {
  const event = await verifyWebhook(await req.text(), req.headers, process.env.WEBHOOK_SECRET!);

  if (event.type === "conversation.completed") {
    await crm.log(event.data);
  }
  return new Response(null, { status: 204 });
}`,
  },
];

const POINTS = [
  { icon: KeyRound, text: "Scoped API keys per workspace" },
  { icon: Webhook, text: "Signed webhooks with retries" },
  { icon: Braces, text: "A typed SDK and an OpenAPI 3.1 document" },
];

export function Developers() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  return (
    <section id="developers" className="scroll-mt-20">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-24 lg:grid-cols-2 [&>*]:min-w-0">
        <FadeIn className="flex flex-col items-start gap-6">
          <SectionLabel n={3}>Developers</SectionLabel>
          <h2 data-reveal className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Put your AI employees inside your own product
          </h2>
          <p data-reveal className="text-muted-foreground text-pretty">
            Send messages, stream replies, read conversations and customers, and react to events from your own code.
          </p>
          <ul data-reveal className="flex flex-col gap-3 text-sm">
            {POINTS.map((p) => (
              <li key={p.text} className="flex items-center gap-3">
                <p.icon className="size-4 text-muted-foreground" />
                {p.text}
              </li>
            ))}
          </ul>
          <Button data-reveal variant="outline" className="rounded-full" asChild>
            <a href={`${apiUrl}/v1/openapi.json`} target="_blank" rel="noreferrer">
              OpenAPI document <ArrowUpRight />
            </a>
          </Button>
        </FadeIn>
        <FadeIn>
          <Tabs defaultValue={SNIPPETS[0]!.id} data-reveal>
            <TabsList className="rounded-full">
              {SNIPPETS.map((s) => (
                <TabsTrigger key={s.id} value={s.id} className="rounded-full">
                  {s.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {SNIPPETS.map((s) => (
              <TabsContent key={s.id} value={s.id}>
                <CodeBlock className="rounded-2xl bg-card shadow-xl">
                  <CodeBlockHeader>
                    <span aria-hidden className="flex gap-1.5">
                      {[0, 1, 2].map((i) => (
                        <span key={i} className="size-2.5 rounded-full bg-muted-foreground/30" />
                      ))}
                    </span>
                    <CodeBlockTitle className="font-mono text-xs">{s.file}</CodeBlockTitle>
                    <CodeBlockActions>
                      <CodeBlockCopyButton value={s.code} />
                    </CodeBlockActions>
                  </CodeBlockHeader>
                  <CodeBlockContent className="text-xs sm:text-sm">{s.code}</CodeBlockContent>
                </CodeBlock>
              </TabsContent>
            ))}
          </Tabs>
        </FadeIn>
      </div>
    </section>
  );
}
