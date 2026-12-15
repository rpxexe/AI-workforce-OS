// Phase G1: test scenarios for an employee's Simulations card, proposed by a model from the employee's settings.
// The admin adds the ones they want; nothing is saved here.
import type { AIProvider } from "@workforce/ai-provider";
import { LANGUAGES, simulationCaseSchema, type EmployeeConfig, type SimulationCase } from "@workforce/shared";
import { draftJson, GeneratorError } from "./generator.ts";

export const SCENARIO_PROMPT = "You write test scenarios for a business's AI employee.";

export function scenarioPrompt(config: EmployeeConfig): string {
  const hindi = config.language.startsWith("hi") || /hindi|hinglish/i.test(`${config.systemInstructions} ${config.description}`);
  return [
    SCENARIO_PROMPT,
    "An AI will play each customer in a text chat with the employee, then a grader checks the expectations. Propose 3 to 5 scenarios that test this employee: the main job done well, an upset customer, an off-topic request, a customer who asks for a person" +
      (hindi ? ", and a customer who writes in Hindi or Hinglish." : "."),
    `The employee:\n${JSON.stringify({
      name: config.name,
      role: config.role,
      description: config.description,
      language: LANGUAGES[config.language as keyof typeof LANGUAGES] ?? config.language,
      instructions: config.systemInstructions,
      goals: config.goals,
    })}`,
    'Answer with only a JSON array, no other text: [{"name": "short title", "persona": "who the customer is and how they talk", "goal": "what they want from this chat", "expectations": "what a good employee does", "maxTurns": 6}]',
  ].join("\n\n");
}

/** The valid scenarios in the model's answer (at most 5); invalid ones are dropped. */
export function parseScenarios(text: string): SimulationCase[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  let raw: unknown;
  try {
    raw = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : draftJson(text)?.scenarios;
  } catch {
    raw = undefined;
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = simulationCaseSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }).slice(0, 5);
}

/** Throws GeneratorError when the answer has no usable scenario, AIProviderError when the model fails. */
export async function suggestScenarios(input: { provider: AIProvider; config: EmployeeConfig; timeoutMs: number }): Promise<SimulationCase[]> {
  let text = "";
  for await (const event of input.provider.stream({
    system: scenarioPrompt(input.config),
    messages: [{ role: "user", content: "Propose the scenarios." }],
    signal: AbortSignal.timeout(input.timeoutMs),
  }))
    if (event.type === "text") text += event.text;
  const scenarios = parseScenarios(text);
  if (scenarios.length === 0) throw new GeneratorError("The model did not answer with scenarios");
  return scenarios;
}
