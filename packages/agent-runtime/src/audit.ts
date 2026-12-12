// Phase D, call audits: a recording made outside the platform is transcribed as one block of text, without speakers.
// The model splits it into turns of the agent (whoever represents the business) and the customer, so the
// workspace's evaluators can grade it like any conversation.
import type { AIProvider } from "@workforce/ai-provider";

export type AuditTurn = { speaker: "agent" | "customer"; text: string };

/** Longest transcript sent to the model (about an hour of talk). */
const MAX_CHARS = 60_000;
const MAX_TURNS = 400;

const SPLIT_PROMPT = `You are given the transcript of a phone call between a business's agent and a customer, as one block of text without speaker labels.
Split it into turns in order. Keep the words exactly as written; do not summarize, translate, fix or add anything.
The agent is whoever represents the business (greets, offers, asks qualifying questions); the customer is the other person.
Answer with JSON only: {"turns": [{"speaker": "agent" | "customer", "text": "..."}]}`;

export function splitRequest(transcript: string) {
  return { system: SPLIT_PROMPT, messages: [{ role: "user" as const, content: `Transcript:\n${transcript.slice(0, MAX_CHARS)}` }] };
}

/** The turns the model returned that are valid; consecutive turns of the same speaker are joined. */
export function parseTurns(text: string): AuditTurn[] {
  let raw: unknown;
  try {
    raw = (JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { turns?: unknown }).turns;
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const turns: AuditTurn[] = [];
  for (const t of raw.slice(0, MAX_TURNS)) {
    const speaker = (t as { speaker?: unknown })?.speaker;
    const words = (t as { text?: unknown })?.text;
    if ((speaker !== "agent" && speaker !== "customer") || typeof words !== "string" || !words.trim()) continue;
    const last = turns.at(-1);
    if (last?.speaker === speaker) last.text = `${last.text} ${words.trim()}`;
    else turns.push({ speaker, text: words.trim() });
  }
  return turns;
}

/** Splits a transcript into agent and customer turns. Throws what the provider throws; [] when the model gave nothing usable. */
export async function splitSpeakers(provider: AIProvider, transcript: string, timeoutMs: number): Promise<AuditTurn[]> {
  let text = "";
  for await (const event of provider.stream({ ...splitRequest(transcript), signal: AbortSignal.timeout(timeoutMs) })) if (event.type === "text") text += event.text;
  return parseTurns(text);
}
