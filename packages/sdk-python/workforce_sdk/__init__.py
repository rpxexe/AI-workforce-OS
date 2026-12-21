"""Python SDK for the AI Workforce public API (/v1).

Standard library only (urllib, hmac, json), Python 3.9+. Mirrors the TypeScript SDK (@workforce/sdk); the routes and shapes
are in the API's OpenAPI document (GET /v1/openapi.json). Objects come back as plain dicts.

    from workforce_sdk import Client
    wf = Client(api_key=os.environ["WORKFORCE_API_KEY"], base_url="https://api.example.com")
    answer = wf.employees.send_message(employee_id, message="Hi", customer="rahul@example.com")
    for event in wf.employees.stream_message(employee_id, message="Hi"):
        if event["type"] == "text":
            print(event["text"], end="")
    for conversation in wf.paginate(wf.conversations.list, employee_id=employee_id):
        print(conversation["title"])
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from typing import Any, Callable, Dict, Iterator, Mapping, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

__all__ = ["Client", "WorkforceError", "WebhookVerificationError", "verify_webhook"]
__version__ = "0.1.0"


class WorkforceError(Exception):
    """An error answer from the API: `status`, `type` (invalid_request, not_found, ...), `issues`, `request_id`."""

    def __init__(self, status: int, body: Optional[dict], request_id: Optional[str]):
        error = (body or {}).get("error") or {}
        super().__init__(error.get("message") or f"HTTP {status}")
        self.status = status
        self.type = error.get("type") or "server_error"
        self.issues = error.get("issues") or []
        self.request_id = request_id


def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part.title() for part in rest)


def _clean(values: Mapping[str, Any]) -> Dict[str, Any]:
    """Drops None, and names fields the way the API spells them (employee_id -> employeeId)."""
    return {_camel(k): v for k, v in values.items() if v is not None}


class Client:
    def __init__(self, api_key: str, base_url: str = "http://localhost:4000", max_retries: int = 2, timeout: float = 120.0):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.max_retries = max_retries
        self.timeout = timeout
        self.employees = _Employees(self)
        self.conversations = _Conversations(self)
        self.customers = _Customers(self)
        self.knowledge = _Knowledge(self)
        self.workflows = _Workflows(self)
        self.executions = _Executions(self)
        self.tools = _Tools(self)
        self.analytics = _Analytics(self)
        self.calls = _Calls(self)
        self.call_lists = _CallLists(self)
        self.phone_numbers = _PhoneNumbers(self)
        self.destinations = _Destinations(self)
        self.call_consents = _CallConsents(self)
        self.broadcasts = _Broadcasts(self)
        self.demo_links = _DemoLinks(self)
        self.voices = _Voices(self)
        self.webhooks = _Webhooks(self)
        self.calendar = _Calendar(self)
        self.wallet = _Wallet(self)

    def _open(self, method: str, path: str, query: Optional[Mapping[str, Any]] = None, body: Any = None,
              idempotent: bool = False, idempotency_key: Optional[str] = None, accept: str = "application/json"):
        url = self.base_url + path
        if query:
            url += "?" + urlencode({k: (str(v).lower() if isinstance(v, bool) else v) for k, v in _clean(query).items()})
        # Writes that may be retried get a key, so a retry after a lost answer does not act twice.
        key = idempotency_key or (str(uuid.uuid4()) if idempotent else None)
        retryable = method == "GET" or key is not None
        headers = {"Authorization": f"Bearer {self.api_key}", "Accept": accept, "User-Agent": f"workforce-sdk-python/{__version__}"}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        if key:
            headers["Idempotency-Key"] = key
        attempt = 0
        while True:
            try:
                return urlopen(Request(url, data=data, headers=headers, method=method), timeout=self.timeout)
            except HTTPError as err:
                if retryable and attempt < self.max_retries and (err.code == 429 or err.code >= 500):
                    after = err.headers.get("Retry-After")
                    time.sleep(min(float(after), 60) if after else 0.5 * 2 ** attempt)
                    attempt += 1
                    continue
                try:
                    payload = json.loads(err.read() or b"null")
                except ValueError:
                    payload = None
                raise WorkforceError(err.code, payload, err.headers.get("request-id")) from None
            except URLError:
                if not retryable or attempt >= self.max_retries:
                    raise
                time.sleep(0.5 * 2 ** attempt)
                attempt += 1

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        with self._open(method, path, **kwargs) as res:
            return json.loads(res.read())

    def _events(self, method: str, path: str, body: Any) -> Iterator[dict]:
        with self._open(method, path, body=body, accept="text/event-stream") as res:
            for raw in res:
                line = raw.decode().rstrip("\r\n")
                if line.startswith("data: "):
                    yield json.loads(line[6:])

    def paginate(self, list_method: Callable[..., dict], **query: Any) -> Iterator[dict]:
        """Every item of a list, page after page: `for c in wf.paginate(wf.conversations.list, employee_id=...)`."""
        cursor = query.pop("cursor", None)
        while True:
            page = list_method(**query, cursor=cursor)
            yield from page["data"]
            cursor = page.get("nextCursor")
            if not cursor:
                return


def _id(value: str) -> str:
    return quote(value, safe="")


class _Namespace:
    def __init__(self, client: Client):
        self._c = client


class _Employees(_Namespace):
    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None, status: Optional[str] = None) -> dict:
        return self._c._request("GET", "/v1/employees", query={"limit": limit, "cursor": cursor, "status": status})

    def get(self, employee_id: str) -> dict:
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}")

    def create(self, name: str, role: str, idempotency_key: Optional[str] = None, **fields: Any) -> dict:
        """Version 1, not published. Optional: description, personality, instructions, goals, language, time_zone."""
        return self._c._request("POST", "/v1/employees", body=_clean({"name": name, "role": role, **fields}), idempotent=True, idempotency_key=idempotency_key)

    def save_version(self, employee_id: str, idempotency_key: Optional[str] = None, **fields: Any) -> dict:
        """A new version with these fields changed; customers keep the published one until `publish`."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/versions", body=_clean(fields), idempotent=True, idempotency_key=idempotency_key)

    def publish(self, employee_id: str, version: Optional[int] = None) -> dict:
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/publish", body=_clean({"version": version}))

    def send_message(self, employee_id: str, message: str, conversation_id: Optional[str] = None, customer: Optional[str] = None,
                     idempotency_key: Optional[str] = None, variables: Optional[Mapping[str, Any]] = None) -> dict:
        """The published version answers; the reply comes back whole. `variables` fill {{tags}} in its instructions."""
        body = _clean({"message": message, "conversation_id": conversation_id, "customer": customer, "variables": variables})
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/messages", body=body, idempotent=True, idempotency_key=idempotency_key)

    def stream_message(self, employee_id: str, message: str, conversation_id: Optional[str] = None, customer: Optional[str] = None,
                       variables: Optional[Mapping[str, Any]] = None) -> Iterator[dict]:
        """The reply as it is written: {"type": "text"} pieces, then "done" (or "error"). Not retried."""
        body = _clean({"message": message, "conversation_id": conversation_id, "customer": customer, "variables": variables})
        return self._c._events("POST", f"/v1/employees/{_id(employee_id)}/messages/stream", body)

    def get_settings(self, employee_id: str, version: Optional[int] = None) -> dict:
        """A version's settings (default: the latest). Change them with save_version(working_hours=..., escalation=..., calls=..., post_call=...)."""
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/settings", query={"version": version})

    def list_tools(self, employee_id: str) -> dict:
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/tools")

    def set_tools(self, employee_id: str, tools: list) -> dict:
        """Replaces the tools the employee may use: [{"name": "web_search", "config": {}}]. Applies at once (not per version)."""
        return self._c._request("PUT", f"/v1/employees/{_id(employee_id)}/tools", body={"tools": tools}, idempotent=True)

    def get_providers(self, employee_id: str) -> dict:
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/providers")

    def set_providers(self, employee_id: str, llm: Optional[dict] = None, stt: Optional[dict] = None, tts: Optional[dict] = None,
                      email: Optional[dict] = None) -> dict:
        """The AI model (llm={"connectionId": None, "model": "..."}) and voice (tts={"connectionId": ..., "voice": "..."}). Applies at once."""
        return self._c._request("PUT", f"/v1/employees/{_id(employee_id)}/providers", body=_clean({"llm": llm, "stt": stt, "tts": tts, "email": email}),
                                idempotent=True)

    def pause(self, employee_id: str) -> dict:
        """Stops answering on every channel until `resume`."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/pause")

    def resume(self, employee_id: str) -> dict:
        """Active again (needs a published version; 402 while a marketplace monthly fee is unpaid)."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/resume")

    def duplicate(self, employee_id: str, idempotency_key: Optional[str] = None) -> dict:
        """A new employee with the latest settings, named "<name> (copy)"; not published."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/duplicate", idempotent=True, idempotency_key=idempotency_key)

    def generate(self, description: str, answers: Optional[list] = None, timezone: Optional[str] = None, effort: Optional[str] = None) -> dict:
        """A draft from a description, written by AI (charged; 10 an hour per workspace). Creates nothing: pass draft["employee"] to `create`.
        `answers` are [{"question", "answer"}] for the draft's `missing` questions; effort is lite, standard or thorough."""
        body = _clean({"description": description, "answers": answers, "timezone": timezone, "effort": effort})
        return self._c._request("POST", "/v1/employees/generate", body=body)


class _Conversations(_Namespace):
    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None, employee_id: Optional[str] = None, customer_id: Optional[str] = None,
             channel: Optional[str] = None, status: Optional[str] = None) -> dict:
        query = {"limit": limit, "cursor": cursor, "employee_id": employee_id, "customer_id": customer_id, "channel": channel, "status": status}
        return self._c._request("GET", "/v1/conversations", query=query)

    def get(self, conversation_id: str) -> dict:
        return self._c._request("GET", f"/v1/conversations/{_id(conversation_id)}")

    def resolve(self, conversation_id: str) -> dict:
        return self._c._request("POST", f"/v1/conversations/{_id(conversation_id)}/resolve", idempotent=True)

    def reply(self, conversation_id: str, text: str = "", idempotency_key: Optional[str] = None, media: Optional[dict] = None) -> dict:
        """Replies to the customer as a person (needs conversations:reply); the AI stays silent from then on.
        On WhatsApp, media={"url": "https://...", "kind": "image"|"document"|"video"|"audio", "filename"?} sends a file; text is its caption."""
        return self._c._request("POST", f"/v1/conversations/{_id(conversation_id)}/messages", body=_clean({"text": text, "media": media}),
                                idempotent=True, idempotency_key=idempotency_key)

    def take_over(self, conversation_id: str) -> dict:
        """Takes the conversation over from the AI (needs conversations:reply); give it back with return_to_ai or resolve."""
        return self._c._request("POST", f"/v1/conversations/{_id(conversation_id)}/take-over")

    def assign(self, conversation_id: str, email: Optional[str]) -> dict:
        """Assigns it to a member of the organization by email; None puts it back in the unassigned queue."""
        return self._c._request("POST", f"/v1/conversations/{_id(conversation_id)}/assign", body={"email": email})

    def return_to_ai(self, conversation_id: str) -> dict:
        """Gives a conversation people have back to the AI."""
        return self._c._request("POST", f"/v1/conversations/{_id(conversation_id)}/return-to-ai")


class _Customers(_Namespace):
    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None, external_id: Optional[str] = None) -> dict:
        return self._c._request("GET", "/v1/customers", query={"limit": limit, "cursor": cursor, "external_id": external_id})

    def get(self, customer_id: str) -> dict:
        return self._c._request("GET", f"/v1/customers/{_id(customer_id)}")

    def set_memory(self, customer_id: str, key: str, value: str, category: Optional[str] = None) -> dict:
        body = _clean({"value": value, "category": category})
        return self._c._request("PUT", f"/v1/customers/{_id(customer_id)}/memories/{_id(key)}", body=body, idempotent=True)

    def delete_memory(self, customer_id: str, key: str) -> dict:
        return self._c._request("DELETE", f"/v1/customers/{_id(customer_id)}/memories/{_id(key)}", idempotent=True)

    def export(self, customer_id: str) -> dict:
        """Everything held about the customer (for a data request)."""
        return self._c._request("GET", f"/v1/customers/{_id(customer_id)}/export")

    def clear_memories(self, customer_id: str) -> dict:
        """Forgets every memory, the profile and conversation summaries; conversations stay."""
        return self._c._request("DELETE", f"/v1/customers/{_id(customer_id)}/memories", idempotent=True)


class _Knowledge(_Namespace):
    def list_sources(self, limit: Optional[int] = None, cursor: Optional[str] = None) -> dict:
        return self._c._request("GET", "/v1/knowledge/sources", query={"limit": limit, "cursor": cursor})

    def get_source(self, source_id: str) -> dict:
        return self._c._request("GET", f"/v1/knowledge/sources/{_id(source_id)}")

    def create_source(self, name: str, description: str = "") -> dict:
        return self._c._request("POST", "/v1/knowledge/sources", body={"name": name, "description": description}, idempotent=True)

    def upload_document(self, source_id: str, name: str, content: bytes) -> dict:
        """A PDF, Word, Excel, PowerPoint, TXT, CSV, Markdown or HTML file, up to 10 MB; processed in the background."""
        body = {"name": name, "contentBase64": base64.b64encode(content).decode()}
        return self._c._request("POST", f"/v1/knowledge/sources/{_id(source_id)}/documents", body=body, idempotent=True)

    def search(self, query: str, source_ids: Optional[list] = None, limit: Optional[int] = None) -> dict:
        return self._c._request("POST", "/v1/knowledge/search", body=_clean({"query": query, "source_ids": source_ids, "limit": limit}))

    def list_documents(self, source_id: str, limit: Optional[int] = None, cursor: Optional[str] = None, status: Optional[str] = None) -> dict:
        return self._c._request("GET", f"/v1/knowledge/sources/{_id(source_id)}/documents", query={"limit": limit, "cursor": cursor, "status": status})

    def delete_document(self, document_id: str) -> dict:
        return self._c._request("DELETE", f"/v1/knowledge/documents/{_id(document_id)}")

    def delete_source(self, source_id: str) -> dict:
        """Deletes the source with all its documents."""
        return self._c._request("DELETE", f"/v1/knowledge/sources/{_id(source_id)}")


class _Workflows(_Namespace):
    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None) -> dict:
        return self._c._request("GET", "/v1/workflows", query={"limit": limit, "cursor": cursor})

    def get(self, workflow_id: str) -> dict:
        return self._c._request("GET", f"/v1/workflows/{_id(workflow_id)}")

    def start(self, workflow_id: str, input: Optional[dict] = None, idempotency_key: Optional[str] = None) -> dict:
        """Starts a run of the published version; `input` is what {{trigger.*}} templates read."""
        return self._c._request("POST", f"/v1/workflows/{_id(workflow_id)}/executions", body={"input": input or {}}, idempotent=True,
                                idempotency_key=idempotency_key)

    def create(self, name: str, description: str = "", definition: Optional[dict] = None, idempotency_key: Optional[str] = None) -> dict:
        """Version 1 (blank unless `definition` {"nodes", "edges"} is given), not published."""
        body = _clean({"name": name, "description": description, "definition": definition})
        return self._c._request("POST", "/v1/workflows", body=body, idempotent=True, idempotency_key=idempotency_key)

    def save_version(self, workflow_id: str, name: str, definition: dict, description: str = "", idempotency_key: Optional[str] = None) -> dict:
        """A new version; runs keep using the published one until `publish`."""
        body = {"name": name, "description": description, "definition": definition}
        return self._c._request("POST", f"/v1/workflows/{_id(workflow_id)}/versions", body=body, idempotent=True, idempotency_key=idempotency_key)

    def publish(self, workflow_id: str, version: Optional[int] = None) -> dict:
        """Makes a version live (default: the latest); a 400 lists what blocks it in `issues`."""
        return self._c._request("POST", f"/v1/workflows/{_id(workflow_id)}/publish", body=_clean({"version": version}))


class _Executions(_Namespace):
    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None, workflow_id: Optional[str] = None, status: Optional[str] = None) -> dict:
        return self._c._request("GET", "/v1/executions", query={"limit": limit, "cursor": cursor, "workflow_id": workflow_id, "status": status})

    def get(self, execution_id: str) -> dict:
        return self._c._request("GET", f"/v1/executions/{_id(execution_id)}")

    def retry(self, execution_id: str) -> dict:
        """Runs a failed run again from the step that failed."""
        return self._c._request("POST", f"/v1/executions/{_id(execution_id)}/retry")


class _Tools(_Namespace):
    def list(self) -> dict:
        return self._c._request("GET", "/v1/tools")

    def list_executions(self, limit: Optional[int] = None, cursor: Optional[str] = None, employee_id: Optional[str] = None,
                        conversation_id: Optional[str] = None) -> dict:
        query = {"limit": limit, "cursor": cursor, "employee_id": employee_id, "conversation_id": conversation_id}
        return self._c._request("GET", "/v1/tools/executions", query=query)


class _Analytics(_Namespace):
    def get(self, from_date: str, to_date: str) -> dict:
        """Dates as YYYY-MM-DD; `to_date` is exclusive."""
        return self._c._request("GET", "/v1/analytics", query={"from": from_date, "to": to_date})

    def whatsapp_insights(self, from_date: str, to_date: str, employee_id: Optional[str] = None) -> dict:
        """WhatsApp delivery, read and reply rates, top errors and a split by template; dates as YYYY-MM-DD, `to_date` exclusive."""
        return self._c._request("GET", "/v1/whatsapp/insights", query={"from": from_date, "to": to_date, "employee_id": employee_id})


class _Voices(_Namespace):
    def list(self) -> dict:
        """Voices cloned in the workspace; give `voiceId` as the employee's tts voice."""
        return self._c._request("GET", "/v1/voices")


class _Webhooks(_Namespace):
    def list(self) -> dict:
        return self._c._request("GET", "/v1/webhooks")

    def get(self, endpoint_id: str) -> dict:
        return self._c._request("GET", f"/v1/webhooks/{_id(endpoint_id)}")

    def create(self, url: str, events: list, description: str = "") -> dict:
        """Not retried. The signing secret is in this answer only."""
        return self._c._request("POST", "/v1/webhooks", body={"url": url, "events": events, "description": description})

    def update(self, endpoint_id: str, url: Optional[str] = None, events: Optional[list] = None, description: Optional[str] = None,
               enabled: Optional[bool] = None) -> dict:
        body = _clean({"url": url, "events": events, "description": description, "enabled": enabled})
        return self._c._request("PATCH", f"/v1/webhooks/{_id(endpoint_id)}", body=body)

    def delete(self, endpoint_id: str) -> dict:
        return self._c._request("DELETE", f"/v1/webhooks/{_id(endpoint_id)}")

    def test(self, endpoint_id: str) -> dict:
        """Sends a webhook.test event now; answers with the delivery and its first attempt."""
        return self._c._request("POST", f"/v1/webhooks/{_id(endpoint_id)}/test")


class _DemoLinks(_Namespace):
    def create(self, employee_id: str, label: str, voice: bool = True, expires_at: Optional[str] = None, idempotency_key: Optional[str] = None) -> dict:
        """A public page where anyone can chat with (and call) the published employee. `expires_at` is an ISO 8601 time."""
        body = _clean({"label": label, "voice": voice, "expires_at": expires_at})
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/demo-links", body=body, idempotent=True, idempotency_key=idempotency_key)

    def list(self, employee_id: str) -> dict:
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/demo-links")

    def revoke(self, demo_link_id: str) -> dict:
        """The page stops working at once."""
        return self._c._request("DELETE", f"/v1/demo-links/{_id(demo_link_id)}", idempotent=True)


class _PhoneNumbers(_Namespace):
    def list(self) -> dict:
        """The workspace's numbers, each with its health (the answer rate of its recent calls)."""
        return self._c._request("GET", "/v1/phone-numbers")


class _CallConsents(_Namespace):
    def add(self, phones: list, source: str, idempotency_key: Optional[str] = None) -> dict:
        """Records consent to promotional calls: calls from an Indian 140 number need it. `source` says how it was given."""
        return self._c._request("POST", "/v1/call-consents", body={"phones": phones, "source": source}, idempotent=True, idempotency_key=idempotency_key)

    def withdraw(self, phone: str) -> dict:
        return self._c._request("DELETE", f"/v1/call-consents/{_id(phone)}")

    def check(self, phone: str) -> dict:
        """Whether the number has consent on record (`consented`)."""
        return self._c._request("GET", f"/v1/call-consents/{_id(phone)}")


class _Calendar(_Namespace):
    def list_events(self, from_time: str, to_time: str) -> dict:
        """Meetings the employees booked that start in [from_time, to_time): ISO 8601 times with an offset, at most 62 days."""
        return self._c._request("GET", "/v1/calendar/events", query={"from": from_time, "to": to_time})

    def get_event(self, event_id: str) -> dict:
        return self._c._request("GET", f"/v1/calendar/events/{_id(event_id)}")

    def availability(self, employee_id: str, date: str, duration_minutes: Optional[int] = None) -> dict:
        """Free and busy times on one local date (YYYY-MM-DD) in the employee's time zone."""
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/calendar/availability",
                                query={"date": date, "durationMinutes": duration_minutes})

    def book(self, employee_id: str, title: str, date: str, time: str, duration_minutes: Optional[int] = None,
             attendee_name: Optional[str] = None, attendee_email: Optional[str] = None, notes: Optional[str] = None,
             customer_id: Optional[str] = None, idempotency_key: Optional[str] = None) -> dict:
        """Books a meeting at a local date and time (HH:MM); a taken slot raises WorkforceError 409 listing the busy times."""
        body = _clean({"title": title, "date": date, "time": time, "durationMinutes": duration_minutes, "attendeeName": attendee_name,
                       "attendeeEmail": attendee_email, "notes": notes, "customerId": customer_id})
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/calendar/events", body=body, idempotent=True,
                                idempotency_key=idempotency_key)

    def reschedule(self, event_id: str, date: str, time: str) -> dict:
        """Moves a meeting with a customer to a new local date and time, keeping its length."""
        return self._c._request("POST", f"/v1/calendar/events/{_id(event_id)}/reschedule", body={"date": date, "time": time})

    def cancel(self, event_id: str) -> dict:
        return self._c._request("POST", f"/v1/calendar/events/{_id(event_id)}/cancel")


class _Wallet(_Namespace):
    def get(self) -> dict:
        """The organization's prepaid wallet in rupees (needs billing:read)."""
        return self._c._request("GET", "/v1/wallet")


class _Destinations(_Namespace):
    def list(self, employee_id: str) -> dict:
        """Where the employee's finished calls are sent."""
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/destinations")

    def create(self, employee_id: str, name: str, config: dict, **fields: Any) -> dict:
        """`config` is {"type": "webhook", "url": ...} and so on. Optional: filters, include, enabled. Not retried.
        A webhook's signing secret is in this answer only."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/destinations", body=_clean({"name": name, "config": config, **fields}))

    def delete(self, employee_id: str, destination_id: str) -> dict:
        return self._c._request("DELETE", f"/v1/employees/{_id(employee_id)}/destinations/{_id(destination_id)}")

    def update(self, employee_id: str, destination_id: str, **fields: Any) -> dict:
        """Changes only the fields given: name, config, filters, include, enabled. A webhook keeps its signing secret."""
        return self._c._request("PATCH", f"/v1/employees/{_id(employee_id)}/destinations/{_id(destination_id)}", body=_clean(fields))

    def test(self, employee_id: str, destination_id: str) -> dict:
        """Sends a sample call now; answers with the delivery and its first attempt."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/destinations/{_id(destination_id)}/test")

    def list_deliveries(self, employee_id: str, destination_id: str) -> dict:
        """The latest 50 deliveries, newest first."""
        return self._c._request("GET", f"/v1/employees/{_id(employee_id)}/destinations/{_id(destination_id)}/deliveries")


class _CallLists(_Namespace):
    def create(self, employee_id: str, name: str, rows: list, idempotency_key: Optional[str] = None, **settings: Any) -> dict:
        """A draft; `start` begins calling. Settings as in the API, in snake_case (max_attempts, daily_cap_per_number, ...)."""
        body = _clean({"employee_id": employee_id, "name": name, "rows": rows, **settings})
        return self._c._request("POST", "/v1/call-lists", body=body, idempotent=True, idempotency_key=idempotency_key)

    def get(self, call_list_id: str) -> dict:
        """A list with its contacts counted per status."""
        return self._c._request("GET", f"/v1/call-lists/{_id(call_list_id)}")

    def start(self, call_list_id: str) -> dict:
        return self._c._request("POST", f"/v1/call-lists/{_id(call_list_id)}/start")

    def pause(self, call_list_id: str) -> dict:
        return self._c._request("POST", f"/v1/call-lists/{_id(call_list_id)}/pause")

    def cancel(self, call_list_id: str) -> dict:
        return self._c._request("POST", f"/v1/call-lists/{_id(call_list_id)}/cancel")

    def list(self) -> dict:
        """The workspace's call lists, newest first (at most 100)."""
        return self._c._request("GET", "/v1/call-lists")

    def add_entries(self, call_list_id: str, rows: list, idempotency_key: Optional[str] = None) -> dict:
        """Adds contacts ({"phone", "name"?, "location"?, "budget"?, "data"?}) to a list while it runs; a completed list runs again."""
        return self._c._request("POST", f"/v1/call-lists/{_id(call_list_id)}/entries", body={"rows": rows}, idempotent=True, idempotency_key=idempotency_key)

    def retry(self, call_list_id: str) -> dict:
        """Queues the contacts not reached or failed again; a completed list runs again."""
        return self._c._request("POST", f"/v1/call-lists/{_id(call_list_id)}/retry")

    def update(self, call_list_id: str, budget_usd: Optional[float]) -> dict:
        """Sets the budget; None removes the limit."""
        return self._c._request("PATCH", f"/v1/call-lists/{_id(call_list_id)}", body={"budgetUsd": budget_usd})

    def delete(self, call_list_id: str) -> dict:
        """Deletes a list that is not running (needs calls:delete); its calls stay in the call log."""
        return self._c._request("DELETE", f"/v1/call-lists/{_id(call_list_id)}")

    def estimate(self, calls: int, max_attempts: Optional[int] = None) -> dict:
        """What calling this many contacts may cost."""
        return self._c._request("GET", "/v1/call-lists/estimate", query={"calls": calls, "max_attempts": max_attempts})


class _Broadcasts(_Namespace):
    def create(self, employee_id: str, name: str, template: dict, recipients: list, mapping: Optional[list] = None,
               default_country_code: Optional[str] = None, idempotency_key: Optional[str] = None) -> dict:
        """Sends an approved WhatsApp template ({"name", "language", "category"}) to recipients ({"phone", "data"?}): created and
        launched at once. `mapping` fills the template's variables in order: {"column": key} or {"text": "..."}."""
        body = _clean({"employeeId": employee_id, "name": name, "template": template, "mapping": mapping or [],
                       "recipients": [{"data": {}, **r} for r in recipients], "defaultCountryCode": default_country_code})
        return self._c._request("POST", "/v1/broadcasts", body=body, idempotent=True, idempotency_key=idempotency_key)

    def list(self) -> dict:
        """The workspace's broadcasts, newest first (at most 100)."""
        return self._c._request("GET", "/v1/broadcasts")

    def get(self, broadcast_id: str) -> dict:
        """A broadcast with its recipients counted per status."""
        return self._c._request("GET", f"/v1/broadcasts/{_id(broadcast_id)}")

    def pause(self, broadcast_id: str) -> dict:
        return self._c._request("POST", f"/v1/broadcasts/{_id(broadcast_id)}/pause")

    def resume(self, broadcast_id: str) -> dict:
        return self._c._request("POST", f"/v1/broadcasts/{_id(broadcast_id)}/resume")

    def cancel(self, broadcast_id: str) -> dict:
        """For good: what was sent stays sent, the rest is never sent."""
        return self._c._request("POST", f"/v1/broadcasts/{_id(broadcast_id)}/cancel")


class _Calls(_Namespace):
    def place(self, employee_id: str, to: str, idempotency_key: Optional[str] = None, **fields: Any) -> dict:
        """The published employee calls `to` (E.164). Optional: phone_number_id, greeting, context, metadata, post_call."""
        return self._c._request("POST", f"/v1/employees/{_id(employee_id)}/calls", body=_clean({"to": to, **fields}), idempotent=True,
                                idempotency_key=idempotency_key)

    def list(self, limit: Optional[int] = None, cursor: Optional[str] = None, employee_id: Optional[str] = None, direction: Optional[str] = None,
             status: Optional[str] = None, lead_status: Optional[str] = None) -> dict:
        query = {"limit": limit, "cursor": cursor, "employee_id": employee_id, "direction": direction, "status": status, "lead_status": lead_status}
        return self._c._request("GET", "/v1/calls", query=query)

    def get(self, call_id: str) -> dict:
        """A call with its transcript, analysis and a recording link valid for 7 days."""
        return self._c._request("GET", f"/v1/calls/{_id(call_id)}")

    def bridge(self, phone_number_id: str, salesperson: str, lead: str, salesperson_id: Optional[str] = None,
               metadata: Optional[dict] = None, idempotency_key: Optional[str] = None) -> dict:
        """Rings the salesperson from one of your numbers, then connects them to the lead (recorded). Numbers in E.164."""
        body = _clean({"phoneNumberId": phone_number_id, "salesperson": salesperson, "lead": lead, "salespersonId": salesperson_id, "metadata": metadata})
        return self._c._request("POST", "/v1/calls/bridge", body=body, idempotent=True, idempotency_key=idempotency_key)

    def analytics(self, days: Optional[int] = None, tz: Optional[str] = None) -> dict:
        """Connect rate, lead funnel, best time to call, per employee and provider, time to answer and line spend (needs analytics:read)."""
        return self._c._request("GET", "/v1/calls/analytics", query={"days": days, "tz": tz})

    def delete_recording(self, call_id: str) -> dict:
        """Deletes the call's recording for good (needs calls:delete)."""
        return self._c._request("DELETE", f"/v1/calls/{_id(call_id)}/recording")


# ---- Webhooks ----

class WebhookVerificationError(Exception):
    pass


def verify_webhook(payload: "bytes | str", headers: Mapping[str, str], secret: str, tolerance_sec: int = 300, now: Optional[float] = None) -> dict:
    """Checks a webhook request (Standard Webhooks) and returns its event.

    Pass the raw body exactly as received, the request headers and the endpoint's signing secret (whsec_...). Raises
    WebhookVerificationError when no signature matches or the timestamp is outside `tolerance_sec` (replays). During a
    secret rotation requests carry two signatures, so the old and the new secret both verify. Deduplicate on event["id"].
    """
    lower = {k.lower(): v for k, v in headers.items()}
    msg_id, timestamp, signatures = lower.get("webhook-id"), lower.get("webhook-timestamp"), lower.get("webhook-signature")
    if not msg_id or not timestamp or not signatures:
        raise WebhookVerificationError("Missing webhook-id, webhook-timestamp or webhook-signature")
    try:
        seconds = int(timestamp)
    except ValueError:
        raise WebhookVerificationError("The timestamp is not a number") from None
    if abs((now if now is not None else time.time()) - seconds) > tolerance_sec:
        raise WebhookVerificationError("The timestamp is too old or in the future")
    body = payload if isinstance(payload, bytes) else payload.encode()
    key = base64.b64decode(secret[len("whsec_"):] if secret.startswith("whsec_") else secret)
    expected = base64.b64encode(hmac.new(key, msg_id.encode() + b"." + timestamp.encode() + b"." + body, hashlib.sha256).digest()).decode()
    if not any(s.startswith("v1,") and hmac.compare_digest(s[3:], expected) for s in signatures.split(" ")):
        raise WebhookVerificationError("The signature does not match")
    return json.loads(body)
