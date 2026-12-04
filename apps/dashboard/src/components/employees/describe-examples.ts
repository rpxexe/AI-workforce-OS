// Example descriptions for the "Describe your employee" box, built from what the workspace already has. Plain
// functions (no React), so Node can run describe-examples.test.ts directly.

export type ExampleContext = {
  /** Knowledge source names, newest first. */
  sources: string[];
  /** A WhatsApp account is connected (the organization's own or the platform's). */
  whatsapp: boolean;
  /** The workspace has a phone number. */
  phone: boolean;
  /** The browser's time zone is in India: examples mention Hindi and English. */
  india: boolean;
};

const MAX = 6;

/** Up to 6 examples, the ones that fit the workspace first, then general ones. */
export function describeExamples(c: ExampleContext): string[] {
  const languages = c.india ? " in Hindi and English" : "";
  const fitting = [
    c.sources[0] && `A support assistant that answers customer questions from our "${c.sources[0]}"${c.whatsapp ? " on WhatsApp" : ""} and hands anything it cannot answer to the team`,
    c.phone && `A receptionist who answers calls on our number${languages}, books appointments and texts a confirmation`,
    c.whatsapp && "A WhatsApp assistant that replies to new enquiries within a minute, captures the name and budget, and follows up the next day",
    c.sources[1] && `A sales assistant who explains our offer using "${c.sources[1]}" and books a demo with interested leads`,
  ];
  const general = c.india
    ? [
        "A friendly receptionist for my dental clinic in Pune who books appointments and answers in Hindi and English",
        "A sales assistant for my coaching institute that answers fee questions and books a free demo class",
        "A support agent for my online store that tracks orders, explains returns and collects GST details for invoices",
      ]
    : [
        "A friendly receptionist for my dental clinic who books appointments and reminds patients the day before",
        "A sales assistant for my agency that qualifies leads, asks about budget and timeline, and books a call",
        "A support agent for my online store that tracks orders, explains returns and escalates refunds to the team",
      ];
  return [...new Set([...fitting.filter((e): e is string => Boolean(e)), ...general])].slice(0, MAX);
}

/** Whether a time zone is India's (the browser's resolved zone). */
export const isIndianZone = (zone: string) => zone === "Asia/Kolkata" || zone === "Asia/Calcutta";
