import { z } from "zod";
import { DEFAULT_IDLE_SEC, DEFAULT_MAX_CALL_MIN, e164 } from "./voice.ts";
import type { ChannelKind } from "./channel.ts";
import type { ToolName } from "./tool.ts";
import { defaultPostCallSettings, postCallSettingsSchema } from "./post-call.ts";

export const EMPLOYEE_STATUSES = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

/** Icon keys; the dashboard maps each to an icon. */
export const AVATARS = ["bot", "headset", "briefcase", "sparkles", "shield", "cart", "calendar", "wrench"] as const;

export const LANGUAGES = {
  en: "English",
  "en-IN": "English (India)",
  es: "Spanish",
  fr: "French",
  de: "German",
  pt: "Portuguese",
  it: "Italian",
  nl: "Dutch",
  hi: "Hindi",
  // Callers and writers who switch between Hindi and English: speech recognition listens for both.
  "hi-en": "Hindi + English (Hinglish)",
  ar: "Arabic",
  ja: "Japanese",
  zh: "Chinese",
} as const;

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

const daySchema = z
  .object({ day: z.enum(DAYS), enabled: z.boolean(), start: time, end: time })
  .refine((d) => !d.enabled || d.start < d.end, { path: ["end"], message: "End must be after start" });

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const workingHoursSchema = z.object({
  timezone: z.string().refine(isTimeZone, "Unknown time zone"),
  days: z
    .array(daySchema)
    .length(7)
    .refine((days) => days.every((d, i) => d.day === DAYS[i]), "Days must be Monday to Sunday, in order"),
});

const MEMORY_KEY = /^[a-z][a-z0-9_]{0,49}$/;
export const HANDOFF_RULE_OPERATORS = ["contains", "equals", "at_least", "at_most"] as const;

/** A configured condition that hands a conversation to people: on the customer's message, or on a fact remembered about them. */
export const handoffRuleSchema = z
  .object({
    field: z.enum(["message", "memory"]),
    /** The memory key (e.g. plan), when `field` is memory. */
    key: z.string().trim().max(50),
    operator: z.enum(HANDOFF_RULE_OPERATORS),
    value: z.string().trim().min(1, "Enter a value").max(200),
  })
  .refine((r) => r.field === "message" || MEMORY_KEY.test(r.key), { path: ["key"], message: "Enter a memory key, like plan" })
  .refine((r) => (r.operator !== "at_least" && r.operator !== "at_most") || Number.isFinite(Number(r.value)), {
    path: ["value"],
    message: "Enter a number",
  });
export type HandoffRule = z.infer<typeof handoffRuleSchema>;

export const escalationSchema = z
  .object({
    /** Hands conversations to people on the triggers below; people can take over from the inbox either way. */
    enabled: z.boolean(),
    /** Told by email about every handoff. */
    contactEmail: z.union([z.literal(""), z.email("Enter a valid email")]),
    onCustomerRequest: z.boolean(),
    /** The employee judges it cannot answer reliably. */
    onLowConfidence: z.boolean(),
    /** The employee judges an answer could break policy (legal, medical, refunds beyond policy, threats). */
    onPolicyRisk: z.boolean(),
    /** A tool the employee used failed. */
    onToolFailure: z.boolean(),
    /** Hand off after this many failed attempts to help; 0 turns the trigger off. */
    afterFailedAttempts: z.number().int().min(0).max(10),
    /** High-value customers: a remembered number (e.g. budget) at or above the minimum. Empty key turns it off. */
    highValueKey: z.union([z.literal(""), z.string().trim().regex(MEMORY_KEY, "Use a memory key, like budget")]),
    highValueMinimum: z.number().min(0),
    rules: z.array(handoffRuleSchema).max(10),
    handoffMessage: z.string().trim().max(500),
    /** Phone calls handed off are transferred to this number (a person or a team line); empty: the employee hangs up and someone calls back. */
    transferNumber: z.union([z.literal(""), e164]),
    /** Alert people again (and remind the contact by email) when nobody takes a handed-off conversation within this many minutes; 0 never reminds. */
    reminderMinutes: z.number().int().min(0, "Use 0 to turn reminders off").max(240, "Use at most 240 minutes").default(0),
  })
  .refine((e) => !e.enabled || e.contactEmail !== "", {
    path: ["contactEmail"],
    message: "Add a contact email, or turn escalation off",
  });

export const VOICEMAIL_ACTIONS = ["continue", "hang_up", "leave_message"] as const;
export const LISTENING_PRESETS = ["default", "quiet_office", "noisy_street", "elderly", "custom"] as const;
export type ListeningPreset = (typeof LISTENING_PRESETS)[number];
/** What each preset sets; "custom" starts from the default. */
export const LISTENING_PRESET_VALUES: Record<
  ListeningPreset,
  { preset: ListeningPreset; endpointingMs: number; minWordsToInterrupt: number; confidence: number; minSpeechMs: number }
> = {
  default: { preset: "default", endpointingMs: 400, minWordsToInterrupt: 1, confidence: 0, minSpeechMs: 0 },
  quiet_office: { preset: "quiet_office", endpointingMs: 300, minWordsToInterrupt: 1, confidence: 0, minSpeechMs: 0 },
  // Background voices and traffic: wait longer, ignore unsure speech, and need two words and 0.3 s before stopping.
  noisy_street: { preset: "noisy_street", endpointingMs: 600, minWordsToInterrupt: 2, confidence: 0.6, minSpeechMs: 300 },
  // Slower speech with longer pauses mid-sentence.
  elderly: { preset: "elderly", endpointingMs: 1000, minWordsToInterrupt: 2, confidence: 0, minSpeechMs: 0 },
  custom: { preset: "custom", endpointingMs: 400, minWordsToInterrupt: 1, confidence: 0, minSpeechMs: 0 },
};
export const IDLE_MODES = ["fixed", "ai"] as const;
export const LANGUAGE_SWITCH_MODES = ["fixed", "first_turn", "any_time"] as const;
export const AMBIENT_SOUNDS = ["none", "room", "office", "custom"] as const;

/** How phone calls behave: silence timers, call length, voicemail, background sound and words speech recognition should favour. */
/** Voice expressiveness presets, steady to lively; "voice" keeps the voice's own settings. */
export const EXPRESSIVENESS = ["voice", "steady", "natural", "lively"] as const;
export type Expressiveness = (typeof EXPRESSIVENESS)[number];

export const callSettingsSchema = z.object({
  /** Silence before the employee asks "are you still there?". */
  silencePromptSec: z.number().int().min(5, "Use at least 5 seconds").max(120, "Use at most 120 seconds"),
  /** Silence after that prompt before the employee hangs up. */
  silenceHangUpSec: z.number().int().min(5, "Use at least 5 seconds").max(300, "Use at most 300 seconds"),
  maxCallMinutes: z.number().int().min(1, "Use at least 1 minute").max(120, "Use at most 120 minutes"),
  ambient: z.enum(AMBIENT_SOUNDS),
  ambientVolume: z.number().int().min(0).max(100),
  voicemail: z
    .object({
      action: z.enum(VOICEMAIL_ACTIONS),
      /** "{name}" is replaced with the employee's name. */
      message: z.string().trim().max(500),
    })
    .refine((v) => v.action !== "leave_message" || v.message !== "", { path: ["message"], message: "Write the message to leave" }),
  /** Names and terms speech recognition should favour. */
  keyterms: z
    .array(z.string().trim().min(1, "Term cannot be empty").max(50))
    .max(50)
    .transform((terms) => [...new Set(terms)]),
  // ---- Phase C: call quality. Every field has a default, so versions saved earlier behave as before. ----
  /** How the employee listens: a preset fills the two values; editing one makes it "custom". */
  listening: z
    .object({
      preset: z.enum(LISTENING_PRESETS),
      /** A pause this long ends the caller's turn. */
      endpointingMs: z.number().int().min(100, "Use at least 100 ms").max(3000, "Use at most 3000 ms"),
      /** Words the caller must say over the employee before it stops talking. */
      minWordsToInterrupt: z.number().int().min(1).max(5),
      /** Speech the recognizer is less sure of than this (0 to 0.9) is ignored: TV, people nearby. 0 hears everything. */
      confidence: z.number().min(0).max(0.9).default(0),
      /** The caller talks this long before the employee stops speaking: a cough or "hmm" does not cut it off. */
      minSpeechMs: z.number().int().min(0).max(2000).default(0),
    })
    .default(LISTENING_PRESET_VALUES.default),
  /** Other languages callers may speak (the employee's own is always heard). */
  languages: z
    .array(z.enum(Object.keys(LANGUAGES) as [keyof typeof LANGUAGES, ...(keyof typeof LANGUAGES)[]]))
    .max(4)
    .default([]),
  /** fixed: stay in the employee's language; first_turn: follow the caller's first turn; any_time: follow every turn. */
  languageSwitch: z.enum(LANGUAGE_SWITCH_MODES).default("fixed"),
  /** fixed: the messages below; ai: the model writes each prompt from the conversation (the messages are the fallback). */
  idleMode: z.enum(IDLE_MODES).default("fixed"),
  /** Said in turn on silence before the goodbye; none: "Are you still there?". */
  idleMessages: z.array(z.string().trim().min(1, "Message cannot be empty").max(200)).max(3).default([]),
  /** When the employee should end the call (it says its own goodbye); added to its instructions. */
  endCallWhen: z.string().trim().max(300).default(""),
  /** A short cached phrase plays when the reply's first audio is late. */
  fillers: z.boolean().default(false),
  /** The employee may say "um" or "let me see" now and then. */
  hesitations: z.boolean().default(false),
  /** Inbound calls hear a ring this long before the greeting. */
  ringSeconds: z.number().int().min(0).max(10).default(0),
  /** Outbound calls answered by a call-screening assistant: say who is calling in one line and wait. */
  screener: z
    .object({
      enabled: z.boolean(),
      /** "{name}" is replaced with the employee's name; empty: a default line. */
      message: z.string().trim().max(300),
    })
    .default({ enabled: true, message: "" }),
  /** Whether the caller can talk over the greeting. */
  welcomeInterruptible: z.boolean().default(true),
  /** Speech speed, where the voice provider supports it. */
  voiceSpeed: z.number().min(0.7).max(1.3).default(1),
  /** Names from the employee's knowledge are added to the key terms on calls. */
  knowledgeTerms: z.boolean().default(false),
  /** Keys the caller presses on the phone keypad reach the employee as a turn. Off: key presses are ignored. */
  keypad: z.boolean().default(false),
  /** Background noise between the caller's words is silenced before speech recognition (the recording keeps it). */
  noiseReduction: z.boolean().default(false),
  /** Short "mm-hmm" sounds while the caller talks for a long time, like a person listening. */
  backchannel: z.boolean().default(false),
  /** How much the voice's tone rises and falls (ElevenLabs stability and style); "voice": the voice's own settings. */
  expressiveness: z.enum(EXPRESSIVENESS).default("voice"),
});
export type CallSettings = z.infer<typeof callSettingsSchema>;

export const defaultCallSettings = (limits?: { idleMs: number; maxCallMs: number }): CallSettings => ({
  silencePromptSec: (limits?.idleMs ?? DEFAULT_IDLE_SEC * 1000) / 1000,
  silenceHangUpSec: (limits?.idleMs ?? DEFAULT_IDLE_SEC * 1000) / 1000,
  maxCallMinutes: (limits?.maxCallMs ?? DEFAULT_MAX_CALL_MIN * 60_000) / 60_000,
  ambient: "none",
  ambientVolume: 15,
  voicemail: { action: "continue", message: "" },
  keyterms: [],
  listening: { ...LISTENING_PRESET_VALUES.default },
  languages: [],
  languageSwitch: "fixed",
  idleMode: "fixed",
  idleMessages: [],
  endCallWhen: "",
  fillers: false,
  hesitations: false,
  ringSeconds: 0,
  screener: { enabled: true, message: "" },
  welcomeInterruptible: true,
  voiceSpeed: 1,
  knowledgeTerms: false,
  keypad: false,
  noiseReduction: false,
  backchannel: false,
  expressiveness: "voice",
});

/** Everything about an employee that is versioned. Shared by the dashboard form and the API. */
export const employeeConfigSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  description: z.string().trim().max(500),
  role: z.string().trim().min(1, "Role is required").max(80),
  personality: z.string().trim().max(2000),
  systemInstructions: z.string().trim().max(20000),
  goals: z.array(z.string().trim().min(1, "Goal cannot be empty").max(200)).max(20),
  language: z.enum(Object.keys(LANGUAGES) as [keyof typeof LANGUAGES, ...(keyof typeof LANGUAGES)[]]),
  avatar: z.enum(AVATARS),
  workingHours: workingHoursSchema,
  escalation: escalationSchema,
  /** Optional on input (API clients and templates written before call settings): defaults. */
  calls: callSettingsSchema.default(defaultCallSettings()),
  /** Phase B: what is taken from every call (optional on input: none). */
  postCall: postCallSettingsSchema.default(defaultPostCallSettings()),
});
export type EmployeeConfig = z.infer<typeof employeeConfigSchema>;
export type WorkingHours = EmployeeConfig["workingHours"];

/** Whether `now` falls inside the working hours, read in their own time zone (start inclusive, end exclusive). */
export function isWithinWorkingHours(hours: WorkingHours, now: Date): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: hours.timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = hours.days.find((d) => d.day === String(parts.weekday).slice(0, 3).toLowerCase());
  const clock = `${parts.hour}:${parts.minute}`;
  return !!day?.enabled && day.start <= clock && clock < day.end;
}

export const defaultEmployeeConfig = (timezone = "UTC"): EmployeeConfig => ({
  name: "",
  description: "",
  role: "",
  personality: "",
  systemInstructions: "",
  goals: [],
  language: "en",
  avatar: "bot",
  workingHours: {
    timezone,
    days: DAYS.map((day, i) => ({ day, enabled: i < 5, start: "09:00", end: "17:00" })),
  },
  escalation: defaultEscalation(),
  // New employees sound human from the start; versions saved without these keep them off (defaultCallSettings).
  calls: { ...defaultCallSettings(), fillers: true, hesitations: true },
  postCall: defaultPostCallSettings(),
});

/** Also fills in settings added after a version was saved. */
export const defaultEscalation = (): EmployeeConfig["escalation"] => ({
  enabled: false,
  contactEmail: "",
  onCustomerRequest: true,
  onLowConfidence: true,
  onPolicyRisk: true,
  onToolFailure: false,
  afterFailedAttempts: 3,
  highValueKey: "",
  highValueMinimum: 0,
  rules: [],
  handoffMessage: "",
  transferNumber: "",
  reminderMinutes: 0,
});

export const publishSchema = z.object({ version: z.number().int().positive() });
/** DRAFT is not settable: it only describes an employee that has never been published. */
export const setStatusSchema = z.object({ status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]) });

/**
 * GET employees, newest change first; ?archived=true for the archived ones. Without ?limit= the whole list (pickers,
 * the Current tab: plans cap it at 50); with ?limit= one cursor page (?cursor= from the last one), ?q= matching the
 * latest name or role.
 */
export const listEmployeesQuery = z.object({
  archived: z.enum(["true", "false"]).default("false"),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(1000).optional(),
  // The page before a page (its prevCursor), or the last page; one of cursor, before and last.
  before: z.string().min(1).max(1000).optional(),
  last: z.literal("1").optional(),
  /** Only employees with this tag. */
  tag: z.string().trim().toLowerCase().min(1).max(32).optional(),
});

/** Labels that group employees in the list. Not versioned: they organize the list, they do not change behavior. */
export const employeeTagsSchema = z.object({
  tags: z
    .array(z.string().trim().toLowerCase().min(1, "A tag cannot be empty").max(32, "A tag is at most 32 characters"))
    .max(10, "At most 10 tags")
    .transform((tags) => [...new Set(tags)]),
});

// ---- API responses (dates are ISO strings) ----

export type EmployeeVersion = EmployeeConfig & { number: number; createdBy: string; createdAt: string };

export type EmployeeSummary = Pick<EmployeeConfig, "name" | "role" | "description" | "avatar" | "language"> & {
  id: string;
  status: EmployeeStatus;
  latestVersion: number;
  /** Version number serving production, or null if never published. */
  publishedVersion: number | null;
  updatedAt: string;
  tags: string[];
};

/** One page of employees (?limit= given); pass `nextCursor` back as ?cursor= (same ?archived= and ?q=) for the next. */
export type EmployeePage = { data: EmployeeSummary[]; nextCursor: string | null; prevCursor: string | null };

export type EmployeeDetail = {
  id: string;
  status: EmployeeStatus;
  tags: string[];
  publishedVersion: number | null;
  createdAt: string;
  updatedAt: string;
  /** Newest first; never empty. */
  versions: EmployeeVersion[];
};

/** Body of POST /workspaces/:workspaceId/employees/generate: a plain-language description, plus answers to its follow-up questions. */
export const generateEmployeeSchema = z.object({
  description: z.string().trim().min(10, "Describe the employee in a sentence or two").max(4000),
  answers: z
    .array(z.object({ question: z.string().max(300), answer: z.string().trim().max(1000) }))
    // Every round's answers are sent again, so earlier ones keep counting.
    .max(15)
    .default([]),
  timezone: z.string().max(64).default("UTC"),
  /** How much the generator writes and asks: lite (short, no questions), standard (unset) or thorough (detailed, every useful question). */
  effort: z.enum(["lite", "standard", "thorough"]).optional(),
  /**
   * An update instead of a new draft: the form as it is now plus the draft's tools, knowledge and channels. The model
   * changes only what the answers are about; everything else, the admin's edits included, stays. Checked like a draft.
   */
  base: z
    .object({
      config: z.record(z.string(), z.unknown()),
      tools: z.array(z.object({ name: z.string().max(64), config: z.record(z.string(), z.unknown()).default({}) })).max(30).default([]),
      knowledgeSourceIds: z.array(z.string().max(64)).max(100).default([]),
      channels: z.array(z.string().max(32)).max(10).default([]),
    })
    .optional(),
});
export type GenerateEmployee = z.infer<typeof generateEmployeeSchema>;
export type GenerateEffort = NonNullable<GenerateEmployee["effort"]>;

/** A draft from the generator. Nothing is saved until the admin creates it. */
export type GeneratedEmployee = {
  config: EmployeeConfig;
  tools: { name: ToolName; config: Record<string, unknown> }[];
  knowledgeSourceIds: string[];
  /** Suggested only: channels need settings (origins, numbers, addresses) that cannot be guessed. */
  channels: ChannelKind[];
  /** At most 4 follow-up questions; their answers go back in `answers`. */
  missing: string[];
  /** Updates only: the fields the answers changed (config keys, "tools", "knowledgeSourceIds", "channels"). */
  changed?: string[];
};

/** What the generator works through, in order; each step is reported as the model's answer reaches it. */
export const GENERATE_STEPS = ["read", "identity", "instructions", "tools", "questions", "check"] as const;
/** The steps of an update (`base` given): far fewer, since only the fields the answers touch are written. */
export const UPDATE_STEPS = ["answers", "changes", "check"] as const;
export type GenerateStep = (typeof GENERATE_STEPS)[number] | (typeof UPDATE_STEPS)[number];

/**
 * Events of POST .../employees/generate/stream (server-sent): steps as the model's answer reaches them, what it decided
 * on the way (name, role, language, time zone, each tool), then the validated draft or an error.
 */
export type GenerateEvent =
  | { type: "step"; step: GenerateStep; status: "active" | "done" }
  | { type: "thought"; text: string }
  | { type: "tool"; name: ToolName }
  | { type: "done"; draft: GeneratedEmployee }
  /** `stack`: the server's stack trace, only outside production (it shows server file paths). */
  | { type: "error"; error: string; stack?: string };
