import assert from "node:assert/strict";
import { test } from "node:test";
import { proposalToShow } from "./avo-proposal.ts";

const proposal = { employeeId: "a", changes: [{ field: "personality" as const, value: "Warm" }], reason: "Friendlier" };

test("a proposal shows only in the editor of the employee it was made for", () => {
  assert.equal(proposalToShow(proposal, "a"), proposal);
  assert.equal(proposalToShow(proposal, "b"), null);
  assert.equal(proposalToShow(proposal, undefined), null);
  assert.equal(proposalToShow(undefined, "a"), null);
});
