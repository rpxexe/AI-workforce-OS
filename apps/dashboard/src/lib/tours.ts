// Guided tours: a bubble points at one real button at a time; the person clicks it (or presses Next) and the tour moves
// on, across pages. "wait" steps hold until the app has finished (a draft written, an employee saved). Started from the
// checklist, the tours run as one flow (SETUP_FLOW), with a short card between parts. Every user-facing name lives here.

export const TOUR_NAMES = {
  checklist: "Getting started",
  checklistHint: "Get your first AI employee live in 5 steps.",
  showMe: "Show me how",
  welcome: "Take a 1-minute tour",
  flowDone: "Setup done. Your AI employee is live.",
} as const;

export type TourStep = {
  /** The `data-tour` value of the element to point at. Omitted on a wait step: a card at the top of the page. */
  target?: string;
  /** Where the element lives (may carry `?tab=`); `:employee` is the tour's employee. Omitted: any page. */
  page?: string;
  title: string;
  body: string;
  /** "click": the person clicks the element. "next": a Next button. "wait": moves on by itself once `until` shows. */
  advanceOn: "click" | "next" | "wait";
  /** Wait steps: a CSS selector that appears (visible) when the work is done. */
  until?: string;
  /** Take the employee from the URL (/employees/<id>) when this step ends: the one just created. */
  captureEmployee?: boolean;
  side?: "top" | "right" | "bottom" | "left";
};

export type Tour = { title: string; /** Shown on the card before this part of the flow. */ summary: string; steps: TourStep[]; /** Shown when the last step is done. */ done?: string };

export const TOURS = {
  welcome: {
    title: "Welcome tour",
    summary: "A quick look around the app.",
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
    title: "Create an AI employee",
    summary: "Describe the job in plain words and the AI writes the employee for you.",
    steps: [
      { target: "nav-/employees", title: "Open Employees", body: "Click Employees in the sidebar.", advanceOn: "click", side: "right" },
      { page: "/employees", target: "employee-new", title: "New employee", body: "Click New employee.", advanceOn: "click", side: "bottom" },
      { page: "/employees/new", target: "employee-templates", title: "Pick a template", body: "Click a template close to the job, or write in your own words in the box below. Then press Next.", advanceOn: "next", side: "bottom" },
      { page: "/employees/new", target: "employee-generate", title: "Generate", body: "Click Generate. The AI fills in the form below for you.", advanceOn: "click", side: "bottom" },
      {
        page: "/employees/new", target: "employee-describe", title: "Writing the draft…", advanceOn: "wait", until: '[data-tour="employee-describe"][data-ready="true"]', side: "bottom",
        body: "The AI is writing your employee. This takes a few seconds. If it asks a question, answer it or skip. If it fails, click Generate again.",
      },
      { page: "/employees/new", target: "employee-submit", title: "Check and create", body: "Look over the form below (you can change anything), then click Create employee.", advanceOn: "click", side: "top" },
      {
        title: "Saving your employee…", advanceOn: "wait", until: '[data-tour="employee-test-chat"]', captureEmployee: true,
        body: "One moment. If the form shows a problem in red, fix it and click Create employee again.",
      },
    ],
    done: "Your employee is saved as a draft.",
  },
  "add-knowledge": {
    title: "Add your knowledge",
    summary: "Upload your documents so the employee answers from your facts, then attach them to it.",
    steps: [
      { target: "nav-/knowledge", title: "Open Knowledge", body: "Click Knowledge in the sidebar.", advanceOn: "click", side: "right" },
      { page: "/knowledge", target: "knowledge-new", title: "New source", body: "Click here. A source is a folder for related documents.", advanceOn: "click", side: "bottom" },
      { title: "Name the source", body: "Give it a name (for example \"Price list\") and click Create.", advanceOn: "wait", until: '[data-tour="knowledge-upload"]' },
      {
        target: "knowledge-upload", title: "Upload files", advanceOn: "wait", until: '[data-tour="knowledge-upload"][data-has-documents="true"]', side: "bottom",
        body: "Drop your files here or click to choose, then click Upload. PDF, Word, text or CSV.",
      },
      { page: "/employees/:employee", target: "employee-tab-knowledge", title: "Attach it", body: "Now give the employee this knowledge. Click the Knowledge & tools tab.", advanceOn: "click", side: "bottom" },
      { page: "/employees/:employee", target: "employee-knowledge", title: "Choose the source", body: "Add the source you just made here, then press Next.", advanceOn: "next", side: "top" },
    ],
  },
  "test-chat": {
    title: "Try it in test chat",
    summary: "Talk to your employee the way a customer would, before anyone else does.",
    steps: [
      { page: "/employees/:employee", target: "employee-test-chat", title: "Test chat", body: "Click Test chat.", advanceOn: "click", side: "bottom" },
      { page: "/employees/:employee/chat", target: "chat-message", title: "Say hello", body: "Type a question a customer might ask and press Enter. Press Next when you are happy with the answers.", advanceOn: "next", side: "top" },
    ],
  },
  "connect-channel": {
    title: "Connect a channel",
    summary: "Choose where customers reach the employee: a phone number, WhatsApp, web chat on your site, or email.",
    steps: [
      { page: "/employees/:employee", target: "employee-tab-channels", title: "Channels", body: "Click the Channels tab.", advanceOn: "click", side: "bottom" },
      { page: "/employees/:employee", target: "employee-phone", title: "Phone", body: "Add a phone number here so the employee answers and makes calls.", advanceOn: "next", side: "top" },
      { page: "/employees/:employee", target: "employee-channels", title: "Web chat, WhatsApp, email", body: "Or add web chat for your website, WhatsApp or email here. Press Next when done.", advanceOn: "next", side: "top" },
    ],
  },
  publish: {
    title: "Publish",
    summary: "Make the employee live so customers on every channel reach it.",
    steps: [
      { page: "/employees/:employee", target: "employee-publish", title: "Go live", body: "Click Publish, then confirm.", advanceOn: "click", side: "bottom" },
      { title: "Publishing…", body: "Confirm in the box that opened.", advanceOn: "wait", until: '[data-published="true"]' },
    ],
  },
} satisfies Record<string, Tour>;

export type TourId = keyof typeof TOURS;

/** The checklist's order: started from the checklist, tours run one after another in this order. */
export const SETUP_FLOW = ["create-employee", "add-knowledge", "test-chat", "connect-channel", "publish"] as const satisfies readonly TourId[];

/** The next part of the setup flow after `id`, leaving out parts already done; null when none is left. */
export function nextInFlow(id: TourId, done: readonly TourId[]): TourId | null {
  const at = (SETUP_FLOW as readonly TourId[]).indexOf(id);
  if (at < 0) return null;
  return SETUP_FLOW.slice(at + 1).find((t) => !done.includes(t)) ?? null;
}

/** The step's page with the tour's employee filled in; undefined when the step works on any page. */
export function stepPage(step: TourStep, employeeId: string | null): string | undefined {
  if (!step.page) return undefined;
  if (!step.page.includes(":employee")) return step.page;
  return employeeId ? step.page.replace(":employee", employeeId) : "/employees";
}

/** The employee id in an employee page's path (/employees/<id>, /employees/<id>/chat), not "new". */
export function employeeFromPath(pathname: string): string | null {
  const id = /^\/employees\/([^/?#]+)/.exec(pathname)?.[1];
  return id && id !== "new" ? id : null;
}
