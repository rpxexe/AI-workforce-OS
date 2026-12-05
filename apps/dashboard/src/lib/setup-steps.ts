import type { DashboardSummary } from "@workforce/shared";
import type { TourId } from "./tours.ts";

export type SetupStep = { key: TourId; title: string; description: string; href: string; done: boolean };

/** The Getting started checklist, each step ticked from the workspace's real data. */
export function setupSteps(summary: Pick<DashboardSummary, "employees" | "setup">): SetupStep[] {
  const list = summary.employees.list;
  // The steps after the first are about one employee: the one changed last.
  const first = list[0];
  const employeePage = first ? `/employees/${first.id}` : "/employees/new";
  return [
    { key: "create-employee", title: "Create an AI employee", description: "Describe the job in plain words; the AI fills in the rest.", href: "/employees/new", done: list.length > 0 },
    { key: "add-knowledge", title: "Add your knowledge", description: "Upload price lists, FAQs or policies so answers use your facts.", href: "/knowledge", done: summary.setup.knowledgeSources > 0 },
    { key: "test-chat", title: "Try it in test chat", description: "Chat with your employee the way a customer would.", href: first ? `${employeePage}/chat` : employeePage, done: summary.setup.testChats > 0 },
    { key: "connect-channel", title: "Connect a channel", description: "A phone number, WhatsApp, web chat on your site, or email.", href: `${employeePage}?tab=channels`, done: summary.setup.channels > 0 },
    { key: "publish", title: "Publish", description: "Make it live so customers reach it.", href: employeePage, done: list.some((e) => e.publishedVersion !== null) },
  ];
}

/** localStorage key holding the steps a workspace chose to skip (a JSON array of step keys). */
export const skippedKey = (workspaceId: string) => `get-started-skipped:${workspaceId}`;

/** The skipped step keys from storage; anything unreadable counts as none. */
export function parseSkipped(raw: string | null): TourId[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is TourId => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** The step to work on now: the first one neither done nor skipped; undefined when none is left. */
export function currentStep(steps: SetupStep[], skipped: readonly TourId[]) {
  return steps.find((s) => !s.done && !skipped.includes(s.key));
}
