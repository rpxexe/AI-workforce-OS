import type { PublishCheck } from "@workforce/shared";

/** The line shown above Publish. A warning never disables the button. */
export function publishCheckMessage(check: PublishCheck, version: number): { tone: "ok" | "warn"; text: string } {
  const total = check.run?.total ?? 0;
  switch (check.status) {
    case "passed":
      return { tone: "ok", text: `All ${total} simulations passed` };
    case "failed":
      return { tone: "warn", text: `${check.failed.length} of ${total} simulations failed` };
    case "not_run":
      return { tone: "warn", text: `Simulations have not run on version ${version}` };
    case "running":
      return { tone: "warn", text: "Simulations are still running" };
    case "no_simulations":
      return { tone: "ok", text: "Add simulations to test before publishing" };
  }
}
