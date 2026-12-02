import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { CHANNELS } from "@/components/marketing/channel-list";
import { FEATURES } from "@/components/marketing/features";
import { NavigationMenuLink } from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";

/** A preview tile in a dropdown panel: a small mock, a title and one line. */
function Tile({ href, title, text, children, external }: { href: string; title: string; text: string; children: React.ReactNode; external?: boolean }) {
  const body = (
    <>
      <span aria-hidden className="flex h-28 flex-col justify-end gap-1.5 overflow-hidden rounded-xl border bg-muted/40 p-3">
        {children}
      </span>
      <span className="mt-2 font-medium">{title}</span>
      <span className="text-xs leading-relaxed text-muted-foreground">{text}</span>
    </>
  );
  return (
    <NavigationMenuLink asChild className="rounded-xl p-2">
      {external ? (
        <a href={href} target="_blank" rel="noreferrer">
          {body}
        </a>
      ) : (
        <Link href={href}>{body}</Link>
      )}
    </NavigationMenuLink>
  );
}

/** The panel's bottom strip. */
function PanelFooter() {
  return (
    <div className="flex items-center justify-between gap-4 border-t px-5 py-3 text-sm">
      <span className="text-muted-foreground">
        <span className="font-medium text-foreground">Beta</span> · Avoxbot is in early access
      </span>
      <NavigationMenuLink asChild className="flex-row items-center gap-1.5 p-1">
        <Link href="/sign-up">
          Get started <ArrowRight />
        </Link>
      </NavigationMenuLink>
    </div>
  );
}

export const PANEL = "md:w-[46rem] p-0 group-data-[viewport=false]/navigation-menu:rounded-2xl group-data-[viewport=false]/navigation-menu:shadow-xl";

export function ProductPanel() {
  return (
    <div>
      <div className="grid grid-cols-2 gap-1 p-3">
        {CHANNELS.map((c) => (
          <Tile key={c.id} href="/#channels" title={c.name} text={c.description}>
            <c.icon className="mb-auto size-4 text-muted-foreground" />
            {c.lines.map((line) => (
              <span
                key={line.text}
                className={cn(
                  "max-w-[85%] truncate rounded-md px-2 py-1 text-[10px]",
                  line.from === "customer" ? "self-start bg-muted" : "self-end bg-primary text-primary-foreground",
                )}
              >
                {line.text}
              </span>
            ))}
          </Tile>
        ))}
      </div>
      <PanelFooter />
    </div>
  );
}

export function FeaturesPanel() {
  return (
    <div>
      <ul className="grid grid-cols-2 gap-1 p-3">
        {FEATURES.map((f) => (
          <li key={f.title}>
            <NavigationMenuLink asChild className="flex-row items-start gap-3 rounded-xl p-3">
              <Link href="/#product">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted">
                  <f.icon className="size-4 text-foreground" />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{f.title}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{f.text}</span>
                </span>
              </Link>
            </NavigationMenuLink>
          </li>
        ))}
      </ul>
      <PanelFooter />
    </div>
  );
}

export function DevelopersPanel() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  const code = (lines: string[]) =>
    lines.map((l) => (
      <span key={l} className="truncate text-[10px] text-muted-foreground">
        {l}
      </span>
    ));
  return (
    <div>
      <div className="grid grid-cols-3 gap-1 p-3">
        <Tile href="/#developers" title="API and SDK" text="Send messages and stream replies from your own code.">
          {code(["const wf = createClient({ apiKey })", "wf.employees.streamMessage(id, {", '  message: "Hi"', "})"])}
        </Tile>
        <Tile href="/#developers" title="Webhooks" text="Signed events for conversations, customers and more.">
          {code(["POST /your/webhook", "webhook-signature: v1,…", 'type: "conversation.completed"'])}
        </Tile>
        <Tile href={`${apiUrl}/v1/openapi.json`} external title="OpenAPI document" text="Every route, scope and shape in OpenAPI 3.1.">
          {code(['"openapi": "3.1.0",', '"paths": {', '  "/v1/conversations": …'])}
        </Tile>
      </div>
      <PanelFooter />
    </div>
  );
}
