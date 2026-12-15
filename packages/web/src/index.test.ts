import assert from "node:assert/strict";
import test from "node:test";
import { WebSession } from "./index.ts";

const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

test("WebSession.chat starts a session once and returns the streamed reply", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/chat/wk_1/session")) return Response.json({ token: "tok" });
    return sse([{ type: "text", text: "Hel" }, { type: "text", text: "lo" }, { type: "done", conversation: { id: "c1" } }]);
  }) as typeof fetch;
  try {
    const s = new WebSession({ widgetKey: "wk_1", apiUrl: "https://api.test/" });
    const seen: string[] = [];
    assert.equal(await s.chat("Hi", { onToken: (t) => seen.push(t) }), "Hello");
    assert.equal(await s.chat("Again"), "Hello");
    assert.deepEqual(seen, ["Hel", "lo"]);
    assert.equal(calls.filter((c) => c.url.endsWith("/session")).length, 1);
    const msg = calls.filter((c) => c.url.endsWith("/messages"));
    assert.equal(msg.length, 2);
    assert.equal((msg[0]!.init!.headers as Record<string, string>).authorization, "Bearer tok");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("WebSession.chat throws the error frame's message", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => (url.endsWith("/session") ? Response.json({ token: "t" }) : sse([{ type: "error", error: "boom" }]))) as typeof fetch;
  try {
    await assert.rejects(new WebSession({ widgetKey: "k", apiUrl: "https://a" }).chat("x"), /boom/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
