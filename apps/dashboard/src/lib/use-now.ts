import { useSyncExternalStore } from "react";

const clocks = new Map<number, { now: number; listeners: Set<() => void>; timer?: ReturnType<typeof setInterval> }>();

function clock(ms: number) {
  let c = clocks.get(ms);
  if (!c) {
    c = { now: Date.now(), listeners: new Set() };
    clocks.set(ms, c);
  }
  return c;
}

/** The current time, updated every `ms` by one timer shared by every component asking for the same interval. */
export function useNow(ms: number) {
  return useSyncExternalStore(
    (onChange) => {
      const c = clock(ms);
      c.listeners.add(onChange);
      c.timer ??= setInterval(() => {
        c.now = Date.now();
        for (const listener of c.listeners) listener();
      }, ms);
      return () => {
        c.listeners.delete(onChange);
        if (c.listeners.size === 0) {
          clearInterval(c.timer);
          c.timer = undefined;
        }
      };
    },
    () => clock(ms).now,
    // Lists render their times only once data has loaded in the browser, so the server value is never shown.
    () => clock(ms).now,
  );
}
