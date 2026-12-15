import { DEMO_ENDED } from "@workforce/shared";
import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { MessageSquareOff } from "lucide-react";

export const metadata: Metadata = { title: "Try an AI employee · Avoxbot", robots: { index: false } };

// Read per request: a revoked or expired link must stop working at once.
const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

export default function TryPage({ params }: PageProps<"/try/[token]">) {
  return (
    <section className="mx-auto flex max-w-2xl flex-col gap-6 px-4 pt-16 pb-24">
      <Suspense fallback={<LoadingState rows={3} />}>
        <Demo params={params} />
      </Suspense>
    </section>
  );
}

async function Demo({ params }: Pick<PageProps<"/try/[token]">, "params">) {
  const { token } = await params;
  let res: Response;
  try {
    res = await fetch(`${API}/chat/${encodeURIComponent(token)}/config`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  } catch {
    return <ErrorState message="The demo could not be reached. Try again in a moment." />;
  }
  if (res.status === 404) return <EmptyState icon={MessageSquareOff} title={DEMO_ENDED} description="Ask whoever shared it for a new link." />;
  if (!res.ok) return <ErrorState message="The demo could not be loaded. Try again in a moment." />;
  const { name } = (await res.json()) as { name: string | null };
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{name ? `Talk to ${name}` : "This employee is not available right now"}</h1>
      <p className="text-muted-foreground">
        {name ? "Chat in the window at the bottom right of this page, or use its call button to talk out loud." : "Try again later."}
      </p>
      {name && <script src={`${API}/widget.js`} data-key={token} data-open="true" async />}
    </>
  );
}
