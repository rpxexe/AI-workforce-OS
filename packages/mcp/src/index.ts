#!/usr/bin/env node
// A stdio MCP server that relays every message to the hosted one (POST /mcp), so its tools are always the server's.
// Messages are one JSON object per line. Only protocol messages go to stdout; everything else goes to stderr.
import { createInterface } from "node:readline";

const apiKey = process.env.WORKFORCE_API_KEY;
const baseUrl = process.env.WORKFORCE_BASE_URL?.replace(/\/+$/, "");
if (!apiKey || !baseUrl) {
  console.error("Set WORKFORCE_API_KEY (wfk_...) and WORKFORCE_BASE_URL (your API's address).");
  process.exit(1);
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function relay(line: string) {
  let id: unknown = null;
  let expectsAnswer = true;
  try {
    const message = JSON.parse(line) as { id?: unknown };
    id = message.id ?? null;
    expectsAnswer = message.id !== undefined;
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${apiKey}` },
      body: line,
    });
    if (res.status === 202) return;
    const body = (await res.json()) as { jsonrpc?: string; error?: unknown };
    if (body.jsonrpc) return send(body);
    throw new Error(typeof body.error === "string" ? body.error : `HTTP ${res.status}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    // A notification gets no answer, not even an error.
    if (expectsAnswer) send({ jsonrpc: "2.0", id, error: { code: err instanceof SyntaxError ? -32700 : -32603, message } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim()) void relay(line);
});
