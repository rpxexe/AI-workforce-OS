/** Copy-paste examples for calling one employee through the public API; the key is a placeholder. */
export function employeeSnippets(input: { employeeId: string; apiBase: string; hasPhone: boolean; variables: string[] }) {
  const { employeeId: id, apiBase, hasPhone, variables } = input;
  const vars = Object.fromEntries(variables.map((v) => [v, "..."]));
  const withVars = variables.length > 0;
  const body = JSON.stringify({ message: "Hi", customer: "rahul@example.com", ...(withVars && { variables: vars }) });
  const tsVars = withVars ? `, variables: ${JSON.stringify(vars).replace(/"(\w+)":/g, "$1: ")}` : "";
  const pyVars = withVars ? `, variables=${JSON.stringify(vars)}` : "";
  const bridge = { phoneNumberId: "PHONE_NUMBER_ID", salesperson: "+919800000001", lead: "+919800000002" };

  const curl = [
    `curl ${apiBase}/v1/employees/${id}/messages \\`,
    `  -H "Authorization: Bearer wfk_..." -H "Content-Type: application/json" \\`,
    `  -d '${body}'`,
    "",
    "# Stream the reply as it is written",
    `curl -N ${apiBase}/v1/employees/${id}/messages/stream \\`,
    `  -H "Authorization: Bearer wfk_..." -H "Content-Type: application/json" \\`,
    `  -d '{"message":"Hi"}'`,
    ...(hasPhone
      ? ["", "# Ring a salesperson, then connect them to a lead", `curl ${apiBase}/v1/calls/bridge \\`, `  -H "Authorization: Bearer wfk_..." -H "Content-Type: application/json" \\`, `  -d '${JSON.stringify(bridge)}'`]
      : []),
  ].join("\n");

  const typescript = [
    `import { createClient } from "@workforce/sdk";`,
    "",
    `const wf = createClient({ apiKey: "wfk_...", baseUrl: "${apiBase}" });`,
    "",
    `const { reply } = await wf.employees.sendMessage("${id}", { message: "Hi", customer: "rahul@example.com"${tsVars} });`,
    "",
    `for await (const event of wf.employees.streamMessage("${id}", { message: "Hi" }))`,
    `  if (event.type === "text") process.stdout.write(event.text);`,
    ...(hasPhone
      ? ["", `await wf.calls.bridge({ phoneNumberId: "PHONE_NUMBER_ID", salesperson: "${bridge.salesperson}", lead: "${bridge.lead}" });`]
      : []),
  ].join("\n");

  const python = [
    "from workforce_sdk import Client",
    "",
    `wf = Client(api_key="wfk_...", base_url="${apiBase}")`,
    "",
    `answer = wf.employees.send_message("${id}", message="Hi", customer="rahul@example.com"${pyVars})`,
    `print(answer["reply"]["text"])`,
    "",
    `for event in wf.employees.stream_message("${id}", message="Hi"):`,
    `    if event["type"] == "text":`,
    `        print(event["text"], end="")`,
    ...(hasPhone ? ["", `wf.calls.bridge("PHONE_NUMBER_ID", salesperson="${bridge.salesperson}", lead="${bridge.lead}")`] : []),
  ].join("\n");

  return { curl, typescript, python };
}
