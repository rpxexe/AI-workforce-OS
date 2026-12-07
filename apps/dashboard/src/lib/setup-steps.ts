import type { DashboardSummary } from "@workforce/shared";

export type SetupStep = { key: string; title: string; description: string; href: string; done: boolean };

/** The home page checklist, each step ticked from the workspace's real data. */
export function setupSteps(summary: Pick<DashboardSummary, "employees" | "setup">): SetupStep[] {
  const list = summary.employees.list;
  // The steps after the first are about one employee: the one changed last.
  const first = list[0];
  const employeePage = first ? `/employees/${first.id}` : "/employees/new";
  return [
    { key: "create-employee", title: "Your first AI employee created", description: "Describe the job in plain words; the AI fills in the rest.", href: "/employees/new", done: list.length > 0 },
    { key: "add-knowledge", title: "Your knowledge added", description: "Upload price lists, FAQs or policies so answers use your facts.", href: "/knowledge", done: summary.setup.knowledgeSources > 0 },
    { key: "test-chat", title: "A test chat tried", description: "Chat with your employee the way a customer would.", href: first ? `${employeePage}/chat` : employeePage, done: summary.setup.testChats > 0 },
    { key: "connect-channel", title: "A channel connected", description: "A phone number, WhatsApp, web chat on your site, or email.", href: `${employeePage}?tab=channels`, done: summary.setup.channels > 0 },
    { key: "publish", title: "An employee live", description: "Publish it so customers reach it.", href: employeePage, done: list.some((e) => e.publishedVersion !== null) },
  ];
}
