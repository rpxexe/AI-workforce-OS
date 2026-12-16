"use client";

import { CopyBlock } from "@/components/employees/employee-channels";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { API_URL } from "@/lib/api";

const CURSOR_CONFIG = JSON.stringify({ mcpServers: { "ai-workforce": { url: `${API_URL}/mcp`, headers: { Authorization: "Bearer wfk_..." } } } }, null, 2);

/** How to use the workspace from Claude, Cursor and other AI tools: the hosted MCP server. */
export function ConnectMcp() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>AI tools (MCP)</CardTitle>
        <CardDescription>Manage employees, calls and conversations from Claude, Cursor and other AI tools.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>Add a remote MCP server in your AI tool, with the address below.</li>
          <li>The tool opens this dashboard: an admin chooses the workspace and what the tool may do.</li>
          <li>If the tool cannot sign in that way, give it an API key instead, as in the Cursor example.</li>
        </ol>
        <CopyBlock label="Server address" value={`${API_URL}/mcp`} />
        <CopyBlock label="Claude Code" value={`claude mcp add --transport http ai-workforce ${API_URL}/mcp`} />
        <CopyBlock label="Cursor with an API key (.cursor/mcp.json)" value={CURSOR_CONFIG} />
      </CardContent>
    </Card>
  );
}
