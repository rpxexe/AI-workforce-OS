import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/templates/${name}`, import.meta.url), "utf8"));

test("the n8n workflow has a webhook, a code and a no-op node, wired in order", () => {
  const wf = load("n8n-call-completed.json");
  assert.deepEqual(wf.nodes.map((n: { type: string }) => n.type), ["n8n-nodes-base.webhook", "n8n-nodes-base.code", "n8n-nodes-base.noOp"]);
  for (const from of Object.keys(wf.connections)) assert.ok(wf.nodes.some((n: { name: string }) => n.name === from));
  assert.match(wf.nodes[1].parameters.jsCode, /webhook-signature/);
  assert.equal(wf.nodes[0].parameters.options.rawBody, true);
  assert.match(wf.nodes[1].parameters.jsCode, /getBinaryDataBuffer/);
});

test("the Make blueprint has a custom webhook and a set-variable module", () => {
  const bp = load("make-call-completed.json");
  assert.deepEqual(bp.flow.map((m: { module: string }) => m.module), ["gateway:CustomWebHook", "util:SetVariable2"]);
  assert.ok(bp.metadata);
});
