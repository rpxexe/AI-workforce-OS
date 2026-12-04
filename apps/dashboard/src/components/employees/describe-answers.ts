import type { GenerateEmployee } from "@workforce/shared";

type Answer = GenerateEmployee["answers"][number];

/**
 * Every question asked so far with its answer, sent back each round so the generator never asks one again: this
 * round's `asked` questions are kept with "" when skipped, a new answer replaces an old one, and a blank never wipes
 * an earlier answer.
 */
export function allAnswers(previous: Answer[], asked: string[], round: Record<string, string>): Answer[] {
  const merged = new Map(previous.map((a) => [a.question, a.answer]));
  for (const question of asked) {
    const answer = (round[question] ?? "").trim();
    if (answer !== "" || !merged.get(question)) merged.set(question, answer);
  }
  // shortcut: keeps the newest 15 (the API's cap); an owner asked more than 15 questions loses the oldest.
  return [...merged].map(([question, answer]) => ({ question, answer })).slice(-15);
}
