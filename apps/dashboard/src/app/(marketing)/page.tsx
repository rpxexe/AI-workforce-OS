import type { Metadata } from "next";
import { Channels } from "@/components/marketing/channels";
import { Developers } from "@/components/marketing/developers";
import { Features } from "@/components/marketing/features";
import { FinalCta } from "@/components/marketing/final-cta";
import { Hero } from "@/components/marketing/hero";
import { Pricing } from "@/components/marketing/pricing";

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
      <Channels />
      <Features />
      <Developers />
      <Pricing />
      <FinalCta />
    </>
  );
}
