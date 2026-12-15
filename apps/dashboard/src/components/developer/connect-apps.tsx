"use client";

import { Download } from "lucide-react";
import { CopyBlock } from "@/components/employees/employee-channels";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { API_URL } from "@/lib/api";

/** The same check as `signWebhook` in apps/api/src/public/webhooks.ts. */
export const VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from "node:crypto";

// secret: the "whsec_..." shown once when you create the destination; rawBody: the request body as text.
export function verify(secret, headers, rawBody) {
  const id = headers["webhook-id"];
  const ts = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = Buffer.from("v1," + createHmac("sha256", key).update(\`\${id}.\${ts}.\${rawBody}\`).digest("base64"));
  return String(headers["webhook-signature"]).split(" ").some((s) => {
    const got = Buffer.from(s);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}`;

export const CALL_EXAMPLE = `curl ${API_URL}/v1/calls/bridge \\
  -H "Authorization: Bearer wfk_..." \\
  -H "Content-Type: application/json" \\
  -d '{"phoneNumberId": "PHONE_NUMBER_ID", "salesperson": "+14155550100", "lead": "+14155550123"}'`;

type Tool = { id: string; name: string; summary: string; download?: { href: string; label: string }; steps: string[] };

const RECEIVE =
  "On the employee's page, open Destinations and add one of type Webhook. Paste the address from the step above, save, and copy the signing secret (it is shown once).";

const TOOLS: Tool[] = [
  {
    id: "zapier",
    name: "Zapier",
    summary: "Catch a finished call in a Zap.",
    steps: [
      "In Zapier, create a Zap with the trigger Webhooks by Zapier > Catch Hook. Copy the Custom Webhook URL.",
      RECEIVE,
      "Use Send test on the destination, then Test trigger in Zapier to load the call.completed sample.",
      "Add your actions. Zapier cannot check the signature, so keep the hook URL private, or put a Code by Zapier step with the snippet below first.",
    ],
  },
  {
    id: "make",
    name: "Make",
    summary: "Import a scenario that starts on a finished call.",
    download: { href: "/templates/make-call-completed.json", label: "Make blueprint" },
    steps: [
      "In Make, create a scenario, open the menu and choose Import Blueprint, then pick the file below.",
      "Open the Custom webhook module, click Add, and copy the address Make shows.",
      RECEIVE,
      "Run the scenario once and send a test so Make learns the call fields. Make has no Node step: check the signature on your own server with the snippet below if you need it.",
    ],
  },
  {
    id: "n8n",
    name: "n8n",
    summary: "Import a workflow: webhook, signature check, then your steps.",
    download: { href: "/templates/n8n-call-completed.json", label: "n8n workflow" },
    steps: [
      "In n8n, choose Import from File and pick the file below. Copy the Production URL of the Call completed node.",
      RECEIVE,
      "Open Check signature and replace the SECRET line with your signing secret. Self-hosted n8n needs NODE_FUNCTION_ALLOW_BUILTIN=crypto.",
      "Replace the last node with your own steps and activate the workflow.",
    ],
  },
  {
    id: "ghl",
    name: "GoHighLevel",
    summary: "Start a workflow in GoHighLevel from a call.",
    steps: [
      "In GoHighLevel, create a workflow with the trigger Inbound Webhook. Copy its URL.",
      RECEIVE,
      "Send a test call.completed so GoHighLevel maps the fields, then add actions such as Create/Update Contact or Add Note.",
      "To place a call from a GoHighLevel workflow, add a Custom Webhook action that POSTs to the /v1/calls/bridge example below with your API key as a Bearer header.",
    ],
  },
];

/** Copy-paste setups for no-code tools. They use the signed post-call webhooks and the /v1 API. */
export function ConnectApps() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-base font-medium">Connect apps</h3>
        <p className="text-sm text-muted-foreground">Receive finished calls in your tools, and start calls from them.</p>
      </div>
      <Accordion type="single" collapsible className="flex flex-col gap-3">
        {TOOLS.map((t) => (
          <Card key={t.id} className="py-0">
            <AccordionItem value={t.id} className="border-b-0">
              <AccordionTrigger className="px-6">
                <div className="flex flex-col gap-1 text-left">
                  <CardTitle>{t.name}</CardTitle>
                  <CardDescription>{t.summary}</CardDescription>
                </div>
              </AccordionTrigger>
              <AccordionContent>
                <CardContent className="flex flex-col gap-4">
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
                    {t.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  {t.download && (
                    <Button variant="outline" size="sm" className="self-start" asChild>
                      <a href={t.download.href} download>
                        <Download aria-hidden />
                        Download {t.download.label}
                      </a>
                    </Button>
                  )}
                  <CopyBlock label="Check the signature (Node)" value={VERIFY_SNIPPET} />
                  <CopyBlock label="Start a call through /v1 (needs an API key with calls:write)" value={CALL_EXAMPLE} />
                </CardContent>
              </AccordionContent>
            </AccordionItem>
          </Card>
        ))}
      </Accordion>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Genesys <Badge variant="secondary">Coming soon</Badge>
          </CardTitle>
          <CardDescription>A Genesys Cloud connection is planned. Until then, use the webhook and /v1 steps above.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
