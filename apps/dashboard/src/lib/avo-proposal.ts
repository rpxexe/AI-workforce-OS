import type { AvoProposal, EmployeeConfig } from "@workforce/shared";

/** A proposal and the employee whose draft it was made for. */
export type StoredProposal = AvoProposal & { employeeId: string };

/** Avo's window outlives the page: a proposal made in one employee's editor must never be applied to another's. */
export const proposalToShow = (stored: StoredProposal | undefined, editorId: string | undefined) =>
  stored && stored.employeeId === editorId ? stored : null;

/** The diff's sides, with "before" taken from the live draft (not a copy from when Avo answered). */
export const proposalDiff = (proposal: AvoProposal, draft: EmployeeConfig) => ({
  before: draft,
  after: { ...draft, ...Object.fromEntries(proposal.changes.map((c) => [c.field, c.value])) } as EmployeeConfig,
});
