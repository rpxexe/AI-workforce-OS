"use client";

import { variablesIn, type EmployeeConfig, type PhoneNumberInfo } from "@workforce/shared";
import Link from "next/link";
import { CopyBlock } from "@/components/employees/employee-channels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { API_URL, useApiQuery } from "@/lib/api";
import { employeeSnippets } from "@/lib/employee-snippets";

/** Code to call this employee from the developer API: curl, TypeScript and Python, with its {{variables}}. */
export function EmployeeCode({ workspaceId, employeeId, config }: { workspaceId: string; employeeId: string; config: EmployeeConfig }) {
  const numbers = useApiQuery<PhoneNumberInfo[]>(`/workspaces/${workspaceId}/phone-numbers`);
  const snippets = employeeSnippets({
    employeeId,
    apiBase: API_URL,
    hasPhone: (numbers.data ?? []).some((n) => n.employeeId === employeeId),
    variables: variablesIn([config.description, config.personality, config.systemInstructions, ...config.goals].join("\n")),
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Replace <code>wfk_...</code> with a key from <Link href="/settings?section=api-keys" className="underline underline-offset-2">Settings › API keys</Link>.
        The published version answers.
      </p>
      <Tabs defaultValue="curl">
        <TabsList>
          <TabsTrigger value="curl">curl</TabsTrigger>
          <TabsTrigger value="typescript">TypeScript</TabsTrigger>
          <TabsTrigger value="python">Python</TabsTrigger>
        </TabsList>
        <TabsContent value="curl">
          <CopyBlock label="curl" value={snippets.curl} />
        </TabsContent>
        <TabsContent value="typescript">
          <CopyBlock label="TypeScript" value={snippets.typescript} />
        </TabsContent>
        <TabsContent value="python">
          <CopyBlock label="Python" value={snippets.python} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
