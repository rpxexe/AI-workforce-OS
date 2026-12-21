# workforce-sdk (Python)

Python client for the AI Workforce public API (`/v1`). Standard library only, Python 3.9+.

```python
import os
from workforce_sdk import Client, verify_webhook

wf = Client(api_key=os.environ["WORKFORCE_API_KEY"], base_url="https://api.example.com")

answer = wf.employees.send_message("EMPLOYEE_ID", message="What are your hours?", customer="rahul@example.com")
print(answer["reply"]["text"])

# Fill {{plan}} in the employee's instructions; the value stays on the conversation for later messages.
wf.employees.send_message("EMPLOYEE_ID", message="Can I upgrade?", variables={"plan": "Gold"})

for event in wf.employees.stream_message("EMPLOYEE_ID", message="Hi"):
    if event["type"] == "text":
        print(event["text"], end="")

for conversation in wf.paginate(wf.conversations.list, employee_id="EMPLOYEE_ID"):
    print(conversation["title"])

# In your webhook handler: the raw body, the headers, the endpoint's signing secret.
event = verify_webhook(raw_body, request_headers, os.environ["WORKFORCE_WEBHOOK_SECRET"])
```

Keyword arguments use Python names (`employee_id`, `time_zone`); the SDK sends the API's names. Errors raise
`WorkforceError` (`status`, `type`, `issues`, `request_id`). Reads, and writes that carry an idempotency key (the SDK adds
one), are retried after network errors, 429 and 5xx. The full contract is `GET /v1/openapi.json`.

## Methods

- `employees`: `list`, `get`, `create`, `save_version` (also `working_hours`, `escalation`, `calls`, `post_call`), `publish`,
  `send_message`, `stream_message`, `get_settings`, `list_tools`, `set_tools`, `get_providers`, `set_providers` (AI model and voice),
  `pause`, `resume`, `duplicate`, `generate` (an AI draft from a description; charged, creates nothing)
- `voices`: `list`
- `conversations`: `list`, `get`, `resolve`, `reply` (as a person; key needs `conversations:reply`)
- `customers`: `list`, `get`, `set_memory`, `delete_memory`, `export`, `clear_memories`
- `knowledge`: `list_sources`, `get_source`, `create_source`, `upload_document`, `search`, `list_documents`, `delete_document`, `delete_source`
- `workflows`: `list`, `get`, `start`, `create`, `save_version`, `publish`; `executions`: `list`, `get`, `retry`; `tools`: `list`, `list_executions`
- `analytics`: `get`, `whatsapp_insights`
- `webhooks`: `list`, `get`, `create`, `update`, `delete`, `test` (keys need `webhooks:read` / `webhooks:write`)
- `calls`: `place`, `list`, `get`, `bridge`, `analytics` (`analytics:read`), `delete_recording` (`calls:delete`)
- `call_lists`: `create`, `get`, `list`, `start`, `pause`, `cancel`, `add_entries`, `retry`, `update` (budget), `estimate`,
  `delete` (`calls:delete`)
- `destinations`: `list`, `create`, `update`, `delete`, `test`, `list_deliveries`
- `call_consents`: `add`, `withdraw`, `check`; `calendar`: `list_events` (`calendar:read`)
- `demo_links`, `phone_numbers`, `broadcasts`
- `paginate`, `verify_webhook`

Nested settings (`working_hours`, `escalation`, `calls`, `post_call`) are sent as given, so their keys use the API's names
(`contactEmail`, `maxCallMinutes`).
