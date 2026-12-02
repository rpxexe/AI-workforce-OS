import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { Button } from "@/components/ui/button";

// Placeholder hero; the real sections come in Phase 20.2. Signed-in visitors are redirected to /dashboard in proxy.ts.
export default function LandingPage() {
  return (
    <section className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-4 py-32 text-center">
      <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">AI employees that answer every channel</h1>
      <p className="max-w-xl text-lg text-muted-foreground text-pretty">
        Build, deploy and manage AI employees for voice, WhatsApp, web chat and email.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button size="lg" asChild>
          <Link href="/sign-up">Sign up</Link>
        </Button>
        <DemoButton size="lg" />
      </div>
    </section>
  );
}
