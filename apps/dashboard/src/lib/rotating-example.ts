"use client";

// Placeholder text that types itself out: the describe-your-employee card and the command menu.
import { useEffect, useState } from "react";

/** Characters typed per tick, the tick, and how long a typed example stays before the next one. */
const TYPE_STEP = 2;
const TYPE_MS = 35;
const HOLD_MS = 3000;
const REDUCED_HOLD_MS = 5000;

/**
 * Cycles through `examples`, typing each one out (shown in full at once with reduced motion). `example` is the whole
 * current one, which Tab accepts; `shown` is what has been typed. Paused while `running` is false.
 */
export function useRotatingExample(examples: string[], running: boolean) {
  // The first example starts in full, so the box never renders empty (and the server's render matches).
  const [state, setState] = useState({ index: 0, chars: Number.POSITIVE_INFINITY });
  const example = examples.length > 0 ? examples[state.index % examples.length]! : "";
  useEffect(() => {
    if (!running || examples.length < 2) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const next = setTimeout(() => setState((s) => ({ index: s.index + 1, chars: Number.POSITIVE_INFINITY })), REDUCED_HOLD_MS);
      return () => clearTimeout(next);
    }
    const typing = setInterval(() => setState((s) => (s.chars >= example.length ? s : { ...s, chars: s.chars + TYPE_STEP })), TYPE_MS);
    const remaining = Math.max(0, example.length - Math.min(state.chars, example.length));
    const next = setTimeout(() => setState((s) => ({ index: s.index + 1, chars: 0 })), (remaining / TYPE_STEP) * TYPE_MS + HOLD_MS);
    return () => {
      clearInterval(typing);
      clearTimeout(next);
    };
    // Restarts per example; `state.chars` is read once to time the hold of a half-typed example after a pause.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, example, examples.length]);
  return { example, shown: example.slice(0, state.chars) };
}
