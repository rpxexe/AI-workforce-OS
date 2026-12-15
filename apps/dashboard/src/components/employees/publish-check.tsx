"use client";

import type { PublishCheck as Check } from "@workforce/shared";
import { CircleCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useApiQuery } from "@/lib/api";
import { publishCheckMessage } from "@/lib/publish-check";

export type SimulationFailure = Check["failed"][number];

/** How the version's simulations went, above Publish. A warning only: Publish stays enabled. */
export function PublishCheck({
  workspaceId,
  employeeId,
  version,
  onAskAvo,
}: {
  workspaceId: string;
  employeeId: string;
  version: number;
  onAskAvo?: (failure: SimulationFailure) => void;
}) {
  const check = useApiQuery<Check>(`/workspaces/${workspaceId}/employees/${employeeId}/simulations/check?version=${version}`);
  if (!check.data) return check.error ? null : <Spinner />;
  const { tone, text } = publishCheckMessage(check.data, version);
  const Icon = tone === "ok" ? CircleCheck : TriangleAlert;
  return (
    <Alert className={tone === "warn" ? "border-warning/40 bg-warning/10 *:[svg]:text-warning" : undefined}>
      <Icon />
      <AlertTitle>{text}</AlertTitle>
      {check.data.failed.length > 0 && (
        <AlertDescription>
          <ul className="flex flex-col gap-1">
            {check.data.failed.map((f) => (
              <li key={f.caseId} className="flex flex-wrap items-center gap-2">
                <Link href={`/conversations/${f.conversationId}`} className="font-medium underline-offset-2 hover:underline">
                  {f.name}
                </Link>
                {f.finding && <span className="text-muted-foreground">{f.finding}</span>}
                {onAskAvo && (
                  <Button size="sm" variant="outline" onClick={() => onAskAvo(f)}>
                    Ask Avo to fix
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </AlertDescription>
      )}
    </Alert>
  );
}
