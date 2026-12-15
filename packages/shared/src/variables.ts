// Phase G1: {{variables}} in an employee's instructions, filled per conversation. Values come from the API
// (`variables` on a message), a call (its lead details), and a few built-ins.
import { z } from "zod";
import type { EmployeeConfig } from "./employee.ts";
import { MAX_VARIABLES } from "./post-call.ts";

export const VARIABLE_KEY = /^[a-z0-9_]{1,40}$/;
export const MAX_VARIABLE_LENGTH = 200;

export type ConversationValue = string | number | boolean;
export type Variables = Record<string, ConversationValue>;

/** Values sent with a message: null removes a key kept from earlier messages. */
export const variablesSchema = z
  .record(
    z.string().regex(VARIABLE_KEY, "Use lower-case letters, digits and _ (up to 40)"),
    z.union([z.string().max(MAX_VARIABLE_LENGTH), z.number(), z.boolean(), z.null()]),
  )
  .refine((v) => Object.keys(v).length <= MAX_VARIABLES, `At most ${MAX_VARIABLES} variables`);

/** Filled from the conversation itself; a value sent with that name wins. */
export const BUILT_IN_VARIABLES = ["customer_name", "customer_phone", "customer_email", "employee_name", "today", "channel"] as const;

const TAG = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

/** The {{keys}} a text uses, once each. */
export const variablesIn = (text: string) => [...new Set([...text.matchAll(TAG)].map((m) => m[1]!))];

/**
 * Fills each {{key}} once with its value as plain text (newlines become spaces, cut to 200 characters); unknown keys
 * are removed, so the model never sees a raw tag. Tags inside a value are not filled again.
 */
export const fillVariables = (text: string, values: Record<string, ConversationValue>) =>
  text.replace(TAG, (_, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]).replace(/[\r\n]+/g, " ").slice(0, MAX_VARIABLE_LENGTH) : "",
  );

/** Stored values with an update applied: later values win, null deletes. */
export function mergeVariables(stored: Variables | null | undefined, update: Record<string, ConversationValue | null> | undefined): Variables {
  const merged: Variables = { ...(stored ?? {}) };
  for (const [key, value] of Object.entries(update ?? {})) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

/** True when an update would grow the conversation past MAX_VARIABLES keys (the schema only caps one message). A conversation already over the cap still accepts messages that do not add keys. */
export const tooManyVariables = (stored: Variables | null | undefined, update: Record<string, ConversationValue | null> | undefined) => {
  const size = Object.keys(mergeVariables(stored, update)).length;
  return size > MAX_VARIABLES && size > Object.keys(stored ?? {}).length;
};

/** A customer's own words (memory) made safe to fill into instructions: no braces, angle brackets, quotes, backticks or newlines. */
export const customerValue = (value: string) => value.replace(/[{}<>"`\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/** Primitive values under valid keys only: call details come from uploaded sheets and dial requests. */
export function variablesFrom(...sources: unknown[]): Variables {
  const out: Variables = {};
  for (const source of sources)
    if (source && typeof source === "object" && !Array.isArray(source))
      for (const [key, value] of Object.entries(source))
        if (VARIABLE_KEY.test(key) && (typeof value === "string" || typeof value === "number" || typeof value === "boolean"))
          out[key] = typeof value === "string" ? value.slice(0, MAX_VARIABLE_LENGTH) : value;
  return out;
}

/** The employee with its text fields filled (description, personality, instructions, goals). */
export const renderEmployee = (config: EmployeeConfig, values: Record<string, ConversationValue>): EmployeeConfig => ({
  ...config,
  description: fillVariables(config.description, values),
  personality: fillVariables(config.personality, values),
  systemInstructions: fillVariables(config.systemInstructions, values),
  goals: config.goals.map((g) => fillVariables(g, values)),
});
