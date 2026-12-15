import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// The inbox helper is called Sidekick on screen; code names (CopilotSuggestion, /copilot, the copilot task) stay.
const root = join(import.meta.dirname, "..", "..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".tsx") ? [path] : [];
  });

/** Lines showing "Copilot" to a person: comments and identifiers (`<Copilot`, `function Copilot`) are not. */
function visibleCopilot(source: string): string[] {
  const code = source.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").replace(/^\s*\/\/.*$/gm, "");
  return code.split("\n").filter((line) => /(?<!<\/?|function |type )\bCopilot\b/.test(line));
}

test("no user-facing text says Copilot", () => {
  const sources = [
    ...files(join(root, "src", "app")),
    ...files(join(root, "src", "components")),
    join(root, "..", "..", "packages", "shared", "src", "ai.ts"),
    join(root, "..", "..", "apps", "api", "src", "assistant.ts"),
  ];
  const hits = sources.flatMap((path) => visibleCopilot(readFileSync(path, "utf8")).map((line) => `${path}: ${line.trim()}`));
  assert.deepEqual(hits, []);
});
