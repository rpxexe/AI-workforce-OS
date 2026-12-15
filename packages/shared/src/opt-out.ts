// STOP / START keywords for SMS and WhatsApp opt-outs.
const WORDS = {
  sms: { stop: ["stop", "stopall", "unsubscribe", "cancel", "end", "quit"], start: ["start", "unstop"] },
  whatsapp: { stop: ["stop", "unsubscribe"], start: ["start"] },
} as const;

/** Whether the whole message is a stop or start keyword (case and surrounding space or punctuation ignored). */
export function optOutKeyword(text: string, channel: "sms" | "whatsapp"): "stop" | "start" | null {
  const word = text.trim().replace(/[\s.!?,;:]+$/, "").toLowerCase();
  const words: Record<"stop" | "start", readonly string[]> = WORDS[channel];
  return words.stop.includes(word) ? "stop" : words.start.includes(word) ? "start" : null;
}
