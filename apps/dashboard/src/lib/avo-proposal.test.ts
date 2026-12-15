import assert from "node:assert/strict";
import { test } from "node:test";
import { proposalDiff, proposalToShow } from "./avo-proposal.ts";

const proposal = { employeeId: "a", changes: [{ field: "personality" as const, value: "Warm" }], reason: "Friendlier" };

test("a proposal shows only in the editor of the employee it was made for", () => {
  assert.equal(proposalToShow(proposal, "a"), proposal);
  assert.equal(proposalToShow(proposal, "b"), null);
  assert.equal(proposalToShow(proposal, undefined), null);
  assert.equal(proposalToShow(undefined, "a"), null);
});

test("the diff's before side follows the live draft", () => {
  const a = proposalDiff(proposal, { personality: "Dry" } as never);
  const b = proposalDiff(proposal, { personality: "Typed since" } as never);
  assert.equal((a.before as { personality: string }).personality, "Dry");
  assert.equal((b.before as { personality: string }).personality, "Typed since");
  assert.equal((b.after as { personality: string }).personality, "Warm");
});
