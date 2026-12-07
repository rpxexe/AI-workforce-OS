"use client";

import type { GenerateEffort } from "@workforce/shared";
import { useStored, writeStored } from "@/lib/stored";

// How describe-to-create runs, chosen on the home page's box and the New employee card; kept in this browser.

export type DescribeSettings = {
  /** required: the admin checks the form and clicks Create. auto: the employee is created (as a draft) once written. */
  approval: "required" | "auto";
  /** The draft is shown as a plan first and fills the form only once approved. */
  plan: boolean;
  effort: GenerateEffort;
};

const KEY = "describe-settings";
export const DEFAULT_DESCRIBE_SETTINGS: DescribeSettings = { approval: "required", plan: false, effort: "standard" };

/** The stored settings over the defaults; anything unreadable counts as the default. */
export function parseDescribeSettings(raw: string | null): DescribeSettings {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
    return {
      approval: o.approval === "auto" ? "auto" : "required",
      plan: o.plan === true,
      effort: o.effort === "lite" || o.effort === "thorough" ? o.effort : "standard",
    };
  } catch {
    return DEFAULT_DESCRIBE_SETTINGS;
  }
}

export function useDescribeSettings(): [DescribeSettings, (patch: Partial<DescribeSettings>) => void] {
  const settings = parseDescribeSettings(useStored("local", KEY));
  return [settings, (patch) => writeStored("local", KEY, JSON.stringify({ ...settings, ...patch }))];
}

/** Saved descriptions, per workspace, newest first. */
export type SavedPrompt = { title: string; text: string };
const savedKey = (workspaceId: string) => `saved-prompts:${workspaceId}`;
const MAX_SAVED = 20;

export function parseSavedPrompts(raw: string | null): SavedPrompt[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((p): p is SavedPrompt => typeof p?.title === "string" && typeof p?.text === "string") : [];
  } catch {
    return [];
  }
}

export function useSavedPrompts(workspaceId: string) {
  const prompts = parseSavedPrompts(useStored("local", savedKey(workspaceId)));
  const write = (next: SavedPrompt[]) => writeStored("local", savedKey(workspaceId), next.length ? JSON.stringify(next) : null);
  return {
    prompts,
    save: (text: string) => {
      const clean = text.trim();
      const title = clean.length > 48 ? `${clean.slice(0, 47)}…` : clean;
      write([{ title, text: clean }, ...prompts.filter((p) => p.text !== clean)].slice(0, MAX_SAVED));
    },
    remove: (text: string) => write(prompts.filter((p) => p.text !== text)),
  };
}
