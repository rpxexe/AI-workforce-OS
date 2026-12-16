# Phase G2: developer tools and numbers (design)

Date: 2026-12-16. Branch `feat/developer-tools` (from `main`).
Roadmap: section 9 of the OmniDimension parity plan, without the Phase H items.

## Intent

Everything an owner can do with calls in the dashboard should also be possible from code and from AI tools such as
Claude and Cursor. Numbers an organization already owns should be safer to call from.

## Owner decisions

- **Buying numbers is not built.** Who pays the carrier is undecided. This leaves out search, buy, release, renewal
  tracking and identity (eKYC) upload.
- Everything else in G2 is built.

## Goals

1. **Public API.** List and read calls, place an AI call, list phone numbers, create and control call lists, and
   manage post-call destinations. Every route has a TypeScript and a Python SDK method.
2. **MCP server.** One tool per suitable `/v1` route, generated from `PUBLIC_ROUTES`, so a new route becomes a tool
   without more code.
   - Hosted at `POST /mcp`, with an API key or OAuth.
   - `@workforce/mcp`, a stdio command for npm that relays to the hosted server. Publishing it is left to the owner.
3. **Salesperson phones.** Each team member can have a phone number, offered in the bridge call dialog.
4. **Number health.** A score from the answer rate of recent outbound calls.
5. **SIP presets.** Setup steps per carrier, including Vobiz.
6. **India 140 numbers.** Calls from a 140 (promotional) number need a consent record for the person called.

## Already built, not repeated

Rotation over an employee's numbers and the daily cap per number (call lists, Phase E).

## Non-goals

Buying numbers; white-label, reseller, wallet and referrals (Phase H); publishing packages to npm or PyPI.

## Approaches considered for MCP

| Approach | Trade-off |
|---|---|
| Tools generated from `PUBLIC_ROUTES` (chosen) | Always matches the API; scopes, limits and validation are the API's own |
| Hand-written tools | Better wording per tool, but drifts from the API |
| A separate MCP service | Isolated, but one more thing to deploy |

A tool call runs the matching `/v1` route inside the API, so the key check, scope, rate limit, suspension and
validation are not written twice.

## OAuth for the hosted server

- An admin signs in to the dashboard, picks a workspace and scopes, and approves.
- The access token is an ordinary API key that expires after 90 days. It is listed on the API keys page and can be
  revoked there.
- PKCE (S256) is required. Codes work once and expire after 5 minutes.
- Redirect addresses must be https, http on the local machine, or Cursor's and VS Code's own schemes. They must match
  the registered ones exactly.

## Constraints

CLAUDE.md rules. Public shapes only gain fields. Migrations are additive.
