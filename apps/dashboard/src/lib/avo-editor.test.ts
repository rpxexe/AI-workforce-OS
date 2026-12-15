import assert from "node:assert/strict";
import { test } from "node:test";
import { createPendingOpen, currentAvoEmployee, openAvo, registerAvoEditor } from "./avo-editor.ts";

const editor = { id: "e1", draft: () => ({ name: "x" }) as never, apply: () => {}, hasFailures: false };
const focus = { caseId: "c1", conversationId: "v1" };

test("the failed chat stays in focus for every question until the editor unregisters", async () => {
  const off = registerAvoEditor(editor);
  openAvo({ question: "fix", focus });
  assert.deepEqual(currentAvoEmployee()?.focus, focus); // 1st question
  assert.deepEqual(currentAvoEmployee()?.focus, focus); // 2nd question
  openAvo({ question: "improve" }); // no new fix: focus kept
  assert.deepEqual(currentAvoEmployee()?.focus, focus);
  const next = { caseId: "c2", conversationId: "v2" };
  openAvo({ question: "fix", focus: next });
  assert.deepEqual(currentAvoEmployee()?.focus, next);
  off();
  assert.equal(currentAvoEmployee(), null);
  await Promise.resolve(); // gone for good: focus is cleared
  const off2 = registerAvoEditor(editor);
  assert.equal(currentAvoEmployee()?.focus, undefined);
  off2();
});

test("one pending open request: newest wins, taken once", () => {
  const p = createPendingOpen();
  assert.equal(p.take(), null);
  p.hold({ seq: 1, question: "a" });
  p.hold({ seq: 2, question: "b" });
  assert.equal(p.take()?.question, "b");
  assert.equal(p.take(), null);
});

test("a re-register of the same employee keeps the focus; another employee drops it", async () => {
  const off = registerAvoEditor(editor);
  openAvo({ question: "fix", focus });
  off();
  const again = registerAvoEditor({ ...editor, hasFailures: true });
  await Promise.resolve();
  assert.deepEqual(currentAvoEmployee()?.focus, focus);
  again();
  const other = registerAvoEditor({ ...editor, id: "e2" });
  await Promise.resolve();
  assert.equal(currentAvoEmployee()?.focus, undefined);
  other();
});
