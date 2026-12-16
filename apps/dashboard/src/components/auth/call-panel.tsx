"use client";

// Beside every sign-in form: one phone call, drawn the way the app draws a recording. The caller asks, the AI employee
// answers, and each line sits with its own burst of sound. It plays once when the screen opens.
import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";

const BARS = 56;
/** Where the caller stops and where the employee starts, in bars. */
const ASKED = 20;
const ANSWERED = 25;
const STEP_MS = 28;

const CALLS: [path: string, question: string, answer: string][] = [
  ["/sign-up", "Hi, I need to move my appointment.", "Of course. Does Thursday at four work for you?"],
  ["/accept-invitation", "Can I talk to someone on your team?", "Yes. I'm putting you through to them now."],
  ["/forgot-password", "I can't find your address anywhere.", "I've just texted it to you, with directions."],
  ["/reset-password", "I can't find your address anywhere.", "I've just texted it to you, with directions."],
  ["/verify-email", "Did my booking go through?", "It did. You're confirmed for Friday at ten."],
];
const SIGN_IN: [string, string] = ["Are you open on Saturday?", "Yes, from nine to one. Shall I book you in?"];

/** Bar height in percent: a burst that swells and fades, uneven like speech; a thin line while nobody speaks. */
function height(i: number, seed: number) {
  const asking = i < ASKED;
  if (!asking && i < ANSWERED) return 3;
  const at = asking ? (i + 0.5) / ASKED : (i - ANSWERED + 0.5) / (BARS - ANSWERED);
  const uneven = 0.45 + 0.55 * Math.abs(Math.sin(i * 1.7 + seed) * Math.cos(i * 0.6 + seed * 2));
  return Math.round(4 + Math.sin(Math.PI * at) ** 0.6 * uneven * (asking ? 50 : 96));
}

export function CallPanel() {
  const path = usePathname();
  const found = CALLS.find(([p]) => path.startsWith(p));
  const [question, answer] = found ? [found[1], found[2]] : SIGN_IN;
  const starts = (bar: number): CSSProperties => ({ animationDelay: `${200 + bar * STEP_MS}ms` });
  return (
    <aside aria-hidden className="sticky top-0 hidden h-svh overflow-hidden bg-primary text-primary-foreground lg:block">
      {/* Keyed by the call, so a new screen plays its own. */}
      <div key={question} className="grid h-full grid-rows-[1fr_minmax(0,18rem)_1fr] gap-10 py-12">
        <p style={starts(0)} className="max-w-[16ch] self-end px-12 text-3xl leading-tight font-medium tracking-tight text-balance motion-safe:animate-letter xl:text-4xl">
          {question}
        </p>
        <div className="flex items-center gap-[0.4%]">
          {Array.from({ length: BARS }, (_, i) => (
            <span key={i} style={{ height: `${height(i, question.length)}%`, ...starts(i) }} className="flex-1 rounded-full bg-primary-foreground motion-safe:animate-speak" />
          ))}
        </div>
        <p style={starts(ANSWERED)} className="ml-auto max-w-[18ch] px-12 text-right text-3xl leading-tight font-medium tracking-tight text-balance motion-safe:animate-letter xl:text-4xl">
          {answer}
        </p>
      </div>
    </aside>
  );
}
