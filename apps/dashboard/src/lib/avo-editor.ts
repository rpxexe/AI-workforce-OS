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
/** The failed simulation Avo is fixing; sent with every question from this editor. */
let focus: AvoOpen["focus"];
let lastId: string | undefined;
let draftVersion = 0;
let request: AvoOpen | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Registers the open editor; returns the unregister function (call it on unmount). */
export function registerAvoEditor(next: AvoEditor) {
  // The editor re-registers when its failures load: the same employee keeps its focus.
  if (editor?.id !== next.id && lastId !== next.id) focus = undefined;
  editor = next;
  lastId = next.id;
  emit();
  return () => {
    if (editor === next) {
      editor = null;
      emit();
      // Cleanup then re-register happen in one commit; only clear when no editor came back.
      queueMicrotask(() => {
        if (!editor) {
          focus = undefined;
          lastId = undefined;
        }
      });
    }
  };
}
export const currentAvoEditor = () => editor;

/** The `employee` part of Avo's request: the open editor's draft, plus the failed simulation in focus. */
export const currentAvoEmployee = () => (editor ? { id: editor.id, draft: editor.draft(), ...(focus && { focus }) } : null);

/** Holds at most one open request while Avo is busy; the newest wins, and `take` hands it out once. */
export function createPendingOpen() {
  let held: AvoOpen | null = null;
  return {
    hold: (r: AvoOpen) => void (held = r),
    take: () => {
      const r = held;
      held = null;
      return r;
    },
  };
}

/** Tells the proposal diff the draft changed, so it re-renders against the live draft. */
export function touchAvoDraft() {
  draftVersion++;
  emit();
}

/** Opens the Avo window; with a question, asks it at once. */
export function openAvo(options: Omit<AvoOpen, "seq"> = {}) {
  if (editor && options.focus) focus = options.focus;
  request = { ...options, seq: (request?.seq ?? 0) + 1 };
  emit();
}

export const useAvoEditor = () => useSyncExternalStore(subscribe, () => editor, () => null);
export const useAvoOpen = () => useSyncExternalStore(subscribe, () => request, () => null);
export const useAvoDraftVersion = () => useSyncExternalStore(subscribe, () => draftVersion, () => 0);
