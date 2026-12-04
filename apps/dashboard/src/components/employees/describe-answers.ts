import type { GenerateEmployee } from "@workforce/shared";

type Answer = GenerateEmployee["answers"][number];

/** Every answer given so far plus this round's; a new answer to the same question replaces the old one, blanks are skipped. */
export function allAnswers(previous: Answer[], round: Record<string, string>): Answer[] {
  const merged = new Map(previous.map((a) => [a.question, a.answer]));
  for (const [question, answer] of Object.entries(round)) if (answer.trim() !== "") merged.set(question, answer.trim());
  // shortcut: keeps the newest 15 (the API's cap); an owner answering more than 15 questions loses the oldest.
  return [...merged].map(([question, answer]) => ({ question, answer })).slice(-15);
}
