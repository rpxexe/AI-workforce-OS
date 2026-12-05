// Guided tours: a bubble points at one real button at a time; the person clicks it (or presses Next) and the tour moves
// on, across pages. Targets are `data-tour="..."` attributes on existing elements. Every user-facing name lives here.

export const TOUR_NAMES = {
  checklist: "Getting started",
  checklistHint: "Get your first AI employee live in 5 steps.",
  showMe: "Show me how",
  welcome: "Take a 1-minute tour",
} as const;

export type TourStep = {
  /** The `data-tour` value of the element to point at. */
  target: string;
  /** Where the element lives; `:employee` is the tour's employee. Omitted: any page (the sidebar). */
  page?: string;
  title: string;
  body: string;
  /** "click": the person clicks the element itself to go on. "next": a Next button. */
  advanceOn: "click" | "next";
  side?: "top" | "right" | "bottom" | "left";
};

export type Tour = { title: string; steps: TourStep[]; /** Shown when the last step is done. */ done?: string };

export const TOURS = {
  welcome: {
    title: "Welcome tour",
    steps: [
      { target: "nav-/dashboard", title: "Dashboard", body: "Your home page: what needs you now, and how your AI employees are doing.", advanceOn: "next", side: "right" },
      { target: "nav-/employees", title: "Employees", body: "Your AI employees live here. Each one has a job, knowledge and channels it answers on.", advanceOn: "next", side: "right" },
      { target: "nav-/conversations", title: "Conversations", body: "Every chat and message your employees had. Step in and reply yourself at any time.", advanceOn: "next", side: "right" },
      { target: "nav-/calls", title: "Calls", body: "Phone calls with recordings and transcripts, and call lists to ring many people.", advanceOn: "next", side: "right" },
      { target: "nav-/knowledge", title: "Knowledge", body: "Upload your documents (price lists, FAQs) so employees answer from your facts.", advanceOn: "next", side: "right" },
      { target: "nav-show-all", title: "More features", body: "Advanced pages (analytics, quality, workflows) are hidden to keep things simple. Switch them on here when you need them.", advanceOn: "next", side: "right" },
      { target: "command-menu", title: "Search anything", body: "Press Ctrl+K to jump to any page, or ask Avo, the assistant, how to do something.", advanceOn: "next", side: "bottom" },
    ],
    done: "That's the tour. Follow the Getting started steps on the dashboard to go live.",
  },
  "create-employee": {
    title: "Create an employee",
    steps: [
      { target: "nav-/employees", title: "Open Employees", body: "Click Employees in the sidebar.", advanceOn: "click", side: "right" },
      { page: "/employees", target: "employee-new", title: "New employee", body: "Click New employee.", advanceOn: "click", side: "bottom" },
      { page: "/employees/new", target: "employee-templates", title: "Pick a template", body: "Click a template close to the job, or write in your own words in the box below. Then press Next.", advanceOn: "next", side: "bottom" },
      { page: "/employees/new", target: "employee-generate", title: "Generate", body: "Click Generate. The AI fills in the form below for you.", advanceOn: "click", side: "bottom" },
      { page: "/employees/new", target: "employee-submit", title: "Create", body: "Check the form when the draft is ready, then click Create employee.", advanceOn: "click", side: "top" },
    ],
    done: "Your employee is saved as a draft. Next: try it in test chat.",
  },
  "add-knowledge": {
    title: "Add knowledge",
    steps: [
      { target: "nav-/knowledge", title: "Open Knowledge", body: "Click Knowledge in the sidebar.", advanceOn: "click", side: "right" },
      { page: "/knowledge", target: "knowledge-new", title: "New source", body: "Click here, give the source a name, then upload your files on the next page.", advanceOn: "click", side: "bottom" },
    ],
    done: "After uploading, attach the source on your employee's Knowledge & tools tab.",
  },
  "test-chat": {
    title: "Try it in test chat",
    steps: [
      { page: "/employees/:employee", target: "employee-test-chat", title: "Test chat", body: "Click Test chat to talk to your employee like a customer would.", advanceOn: "click", side: "bottom" },
      { page: "/employees/:employee/chat", target: "chat-message", title: "Say hello", body: "Type a question a customer might ask and press Enter.", advanceOn: "next", side: "top" },
    ],
  },
  "connect-channel": {
    title: "Connect a channel",
    steps: [
      { page: "/employees/:employee", target: "employee-tab-channels", title: "Channels", body: "Click the Channels tab.", advanceOn: "click", side: "bottom" },
      { page: "/employees/:employee", target: "employee-phone", title: "Phone", body: "Add a phone number here so the employee answers and makes calls.", advanceOn: "next", side: "top" },
      { page: "/employees/:employee", target: "employee-channels", title: "Web chat, WhatsApp, email", body: "Or add web chat for your website, WhatsApp or email here.", advanceOn: "next", side: "top" },
    ],
    done: "Channels answer once the employee is published.",
  },
  publish: {
    title: "Publish",
    steps: [
      { page: "/employees/:employee", target: "employee-publish", title: "Go live", body: "Click Publish. Customers on every channel are then served this version.", advanceOn: "click", side: "bottom" },
    ],
  },
} satisfies Record<string, Tour>;

export type TourId = keyof typeof TOURS;

/** The step's page with the tour's employee filled in; undefined when the step works on any page. */
export function stepPage(step: TourStep, employeeId: string | null): string | undefined {
  if (!step.page) return undefined;
  if (!step.page.includes(":employee")) return step.page;
  return employeeId ? step.page.replace(":employee", employeeId) : "/employees";
}
