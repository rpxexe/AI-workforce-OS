import type { AvoProposal } from "@workforce/shared";

/** A proposal and the employee whose draft it was made for. */
export type StoredProposal = AvoProposal & { employeeId: string };

/** Avo's window outlives the page: a proposal made in one employee's editor must never be applied to another's. */
export const proposalToShow = (stored: StoredProposal | undefined, editorId: string | undefined) =>
  stored && stored.employeeId === editorId ? stored : null;
