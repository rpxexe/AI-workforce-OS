# @workforce/mcp

MCP server for the AI Workforce API. It lets Claude, Cursor and other AI tools manage AI employees, conversations,
calls, call lists and knowledge in one workspace. No dependencies, Node 18+.

Apps that support remote MCP servers do not need this package: give them `https://<your API address>/mcp` and sign in.

For apps that only start local servers:

```json
{
  "mcpServers": {
    "ai-workforce": {
      "command": "npx",
      "args": ["-y", "@workforce/mcp"],
      "env": { "WORKFORCE_API_KEY": "wfk_...", "WORKFORCE_BASE_URL": "https://api.example.com" }
    }
  }
}
```

Create the key under Settings > API keys. The tools offered are those the key's scopes allow, so give it only what the
AI tool should do: `calls:write` and `messages:write` reach real people.
