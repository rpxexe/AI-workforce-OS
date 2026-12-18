import type { Metadata } from "next";
import { Developers } from "@/components/marketing/developers";
import { Faq } from "@/components/marketing/faq";
import { Features } from "@/components/marketing/features";
import { FinalCta } from "@/components/marketing/final-cta";
import { Hero } from "@/components/marketing/hero";
import { Insights } from "@/components/marketing/insights";
import { Integrations } from "@/components/marketing/integrations";
import { JourneyCanvas } from "@/components/marketing/journey-canvas";
import { PageMotion } from "@/components/marketing/page-motion";
import { Security } from "@/components/marketing/security";
import { UseCases } from "@/components/marketing/use-cases";

export const metadata: Metadata = {
  title: "Avoxbot: AI employees for voice, WhatsApp, web chat and email",
  description:
    "Build an AI employee once. It takes calls, replies on WhatsApp, chats on your website and answers email, remembers every customer and hands off to your team.",
  alternates: { canonical: "/" },
};

// Signed-in visitors are redirected to /dashboard in proxy.ts, so this page stays static.
export default function LandingPage() {
  return (
    <>
      <Hero />
      <UseCases />
      <Insights />
      <JourneyCanvas />
      <Features />
      <Integrations />
      <Security />
      <Developers />
      <Faq />
      <FinalCta />
      <PageMotion />
    </>
  );
}
