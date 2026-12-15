"use client";

import type { AvoProposal, EmployeeConfig } from "@workforce/shared";
import { useSyncExternalStore } from "react";

/** The employee editor, while one is open: Avo reads its draft and its Apply writes into it (nothing is saved). */
export type AvoEditor = {
  id: string;
  draft: () => EmployeeConfig;
  apply: (changes: AvoProposal["changes"]) => void;
  hasFailures: boolean;
};
/** A request to open Avo, optionally asking a question about a failed simulation. */
export type AvoOpen = { seq: number; question?: string; focus?: { caseId: string; conversationId: string } };

let editor: AvoEditor | null = null;
let request: AvoOpen | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Registers the open editor; returns the unregister function (call it on unmount). */
export function registerAvoEditor(next: AvoEditor) {
  editor = next;
  emit();
  return () => {
    if (editor === next) {
      editor = null;
      emit();
    }
  };
}
export const currentAvoEditor = () => editor;

/** Opens the Avo window; with a question, asks it at once. */
export function openAvo(options: Omit<AvoOpen, "seq"> = {}) {
  request = { ...options, seq: (request?.seq ?? 0) + 1 };
  emit();
}

export const useAvoEditor = () => useSyncExternalStore(subscribe, () => editor, () => null);
export const useAvoOpen = () => useSyncExternalStore(subscribe, () => request, () => null);
