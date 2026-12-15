import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { employeeSnippets } from "./employee-snippets.ts";

const base = { employeeId: "emp_123", apiBase: "https://api.example.com" };

test("snippets name the employee, the messages route and its variables", () => {
  const s = employeeSnippets({ ...base, hasPhone: false, variables: ["plan"] });
  for (const code of [s.curl, s.typescript, s.python]) {
    assert.match(code, /emp_123/);
    assert.match(code, /plan/);
    assert.match(code, /wfk_\.\.\./);
    assert.doesNotMatch(code, /bridge/);
  }
  assert.match(s.curl, /https:\/\/api\.example\.com\/v1\/employees\/emp_123\/messages/);
  const plain = employeeSnippets({ ...base, hasPhone: true, variables: [] });
  assert.doesNotMatch(plain.typescript, /variables/);
  for (const code of [plain.curl, plain.typescript, plain.python]) assert.match(code, /bridge/);
});

test("every SDK method the snippets use exists", () => {
  const ts = readFileSync(new URL("../../../../packages/sdk/src/index.ts", import.meta.url), "utf8");
  const py = readFileSync(new URL("../../../../packages/sdk-python/workforce_sdk/__init__.py", import.meta.url), "utf8");
  const s = employeeSnippets({ ...base, hasPhone: true, variables: ["plan"] });
  for (const [, name] of s.typescript.matchAll(/wf\.\w+\.(\w+)\(/g)) assert.match(ts, new RegExp(`\\b${name}: \\(`), name);
  for (const [, name] of s.python.matchAll(/wf\.\w+\.(\w+)\(/g)) assert.match(py, new RegExp(`def ${name}\\(`), name);
});
