"use client";

import { useSyncExternalStore } from "react";

// A value in localStorage or sessionStorage that every component reading it re-renders on, in this tab and others.
const EVENT = "storedchange";
type Area = "local" | "session";
const areaOf = (area: Area) => (area === "local" ? window.localStorage : window.sessionStorage);

const subscribe = (notify: () => void) => {
  window.addEventListener("storage", notify);
  window.addEventListener(EVENT, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(EVENT, notify);
  };
};

/** Writes (or with null removes) the value and tells every reader. */
export function writeStored(area: Area, key: string, value: string | null) {
  try {
    if (value === null) areaOf(area).removeItem(key);
    else areaOf(area).setItem(key, value);
  } catch {
    // Storage full or blocked (private mode): the value just does not persist.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The stored string now, or null (also when storage is blocked); for event handlers. */
export function readStored(area: Area, key: string) {
  try {
    return areaOf(area).getItem(key);
  } catch {
    return null;
  }
}

/** The stored string, or null; null on the server and before hydration. */
export function useStored(area: Area, key: string) {
  return useSyncExternalStore(subscribe, () => readStored(area, key), () => null);
}
