import { ArrowRight, ArrowUpRight, Bot, Braces, Check, KeyRound, ShieldCheck, Terminal, Webhook } from "lucide-react";
import Link from "next/link";
import { LogoMark } from "@/components/logo";
import { InTurn } from "@/components/marketing/in-turn";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "@/components/ui/code-block";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

// Replays when a tab's content remounts. tw-animate-css, off under reduced motion.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500 fill-mode-both";

/** What the stream prints: SDK events `text` then `done` (packages/sdk). Illustrative. */
function StreamOutput() {
  return (
    <InTurn className="flex flex-col gap-3 font-mono text-xs">
      <span className="text-muted-foreground">$ node reply.ts</span>
      <span data-msg className="flex items-start gap-2">
        <LogoMark className="mt-0.5 size-3.5 shrink-0" />
        <span data-msg data-write className="leading-relaxed">
          Yes, Saturday has 10:00 and 11:30 open. Shall I book one for you?
        </span>
      </span>
      <span data-msg className="flex items-center gap-2 text-muted-foreground">
        <Check className="size-3.5 text-success" /> done · conversation saved
      </span>
    </InTurn>
  );
}

/** Deliveries to the endpoint, each verified and answered 204. Event names are real webhook types. */
function WebhookOutput() {
  const rows = ["message.received", "customer.updated", "conversation.completed", "call.completed"];
  return (
    <InTurn className="flex flex-col gap-2 font-mono text-xs">
      <span className="flex items-center gap-2 pb-1 text-muted-foreground">
        <ShieldCheck className="size-3.5" /> signature v1 verified
      </span>
      {rows.map((type) => (
        <span key={type} data-msg className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
          <span className="truncate">{type}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">204</span>
          <Check className="size-3.5 shrink-0 text-success" />
        </span>
      ))}
    </InTurn>
  );
}

// The real SDK calls (packages/sdk). No install line: the SDK is not on npm yet.
const SNIPPETS = [
  {
    id: "stream",
    label: "Stream a reply",
    file: "reply.ts",
    output: "Output",
    Output: StreamOutput,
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
    output: "Deliveries",
    Output: WebhookOutput,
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
  { icon: KeyRound, title: "Scoped API keys", text: "One key per workspace, limited to the scopes it needs." },
  { icon: Webhook, title: "Signed webhooks", text: "Every delivery is signed, and retried if your endpoint fails." },
  { icon: Braces, title: "SDKs and OpenAPI", text: "TypeScript and Python SDKs, and every endpoint in an OpenAPI file." },
  { icon: Bot, title: "MCP server", text: "Let Claude, ChatGPT or Cursor run your workspace through MCP." },
];

export function Developers() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  return (
    <section id="developers" className="scroll-mt-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 py-24">
        <div className="grid items-end gap-6 lg:grid-cols-[1.2fr_1fr]">
          <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">Put your AI employees inside your own product</h2>
          <div className="flex flex-col items-start gap-5">
            <p className="text-muted-foreground text-pretty">
              Send messages, stream replies, read conversations and customers, and react to events from your own code.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button className="rounded-full" asChild>
                <Link href="/docs">
                  Read the docs <ArrowRight />
                </Link>
              </Button>
              <Button variant="outline" className="rounded-full" asChild>
                <a href={`${apiUrl}/v1/openapi.json`} target="_blank" rel="noreferrer">
                  OpenAPI document <ArrowUpRight />
                </a>
              </Button>
              <Button variant="ghost" className="rounded-full" asChild>
                <Link href="/sign-up">
                  Get an API key <ArrowRight />
                </Link>
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <Tabs defaultValue={SNIPPETS[0]!.id} className="gap-0 rounded-3xl border bg-card p-2">
            <TabsList className="m-2 mb-3 rounded-full">
              {SNIPPETS.map((s) => (
                <TabsTrigger key={s.id} value={s.id} className="rounded-full duration-300">
                  {s.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {SNIPPETS.map((s) => (
              <TabsContent key={s.id} value={s.id} className="grid gap-2 lg:grid-cols-[1.45fr_1fr] [&>*]:min-w-0">
                <CodeBlock className={cn("rounded-2xl bg-background", IN)}>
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
                  <CodeBlockContent className="text-xs sm:text-[13px]">{s.code}</CodeBlockContent>
                </CodeBlock>
                <div aria-hidden className={cn("flex flex-col gap-4 rounded-2xl border bg-muted/40 p-4", IN)} style={{ animationDelay: "120ms" }}>
                  <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Terminal className="size-3.5" /> {s.output}
                  </span>
                  <s.Output />
                </div>
              </TabsContent>
            ))}
          </Tabs>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {POINTS.map((p) => (
              <div key={p.title} className="flex flex-col gap-3 rounded-3xl border bg-card p-6">
                <span className="flex size-9 items-center justify-center rounded-xl border bg-muted">
                  <p.icon className="size-4" />
                </span>
                <h3 className="font-semibold tracking-tight">{p.title}</h3>
                <p className="text-sm text-pretty text-muted-foreground">{p.text}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
