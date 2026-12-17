# After Better Auth: Phase H, then the public API and SDKs

Notes from the discussion on 2026-12-16. These are not build plans: each phase needs its own design and the owner's
approval first.

## Phase H: wallet and referrals

Resellers and own domains (H2, H3) were moved to future updates by the owner on 2026-12-17; see the end of this file.

**Wallet and referrals.** The plan fee stays on Stripe; usage is taken from a prepaid balance instead of being added to
the next invoice. At zero, new calls and AI replies stop and calls in progress finish. Top-up, low-balance email,
auto-recharge. A referral credits both sides after the new customer's first payment.
Stripe supports the mandates Indian cards need only through Subscriptions, so auto-recharge may fail there: those
customers top up by hand.

**On hold:** buying phone numbers, until the owner decides who pays the carrier.

## Public API and SDKs, after Phase H

The owner wants `/v1` and both SDKs to cover the app. Today 50 of 51 public endpoints are in both SDKs. Publish 0.1.0 after
the first list, with the production API URL as the default `baseUrl`.

**First**
- WhatsApp insights in both SDKs (the endpoint exists)
- All employee settings: working hours, escalation, call and post-call settings
- Employee tools, AI model and voice; list voices
- Webhook endpoints: create, list, update, delete, test
- Reply to a customer as a person
- List and delete knowledge documents; delete a source

Replying as a person and managing webhooks each get their own API key permission, so existing keys do not gain them.

**Then**
- Employees: pause, duplicate, generate. Call lists: retry, edit, delete, estimate. Calls: analytics, delete a recording
- Destinations: edit, test, deliveries. Customers: export, clear memories. Workflows: create, edit, publish, retry
- Calendar: read. Call consents: check a number

**Dashboard only:** billing, team and roles, API keys, provider and carrier credentials, connecting phone numbers.

**Publishing:** MIT licence and names are settled (`@workforce/sdk`, `workforce-sdk`). Use `pnpm publish`, not `npm publish`.
The npm organization `workforce` must be free or owned by us.

## Future updates

Not scheduled. H2 needs the Phase H wallet; H3 builds on H2.

- **H2, resellers.** A platform admin approves an organization as a reseller. It creates client organizations, sets their
  limits and prices, and sees their usage. Clients see the reseller's name, logo and colour in the dashboard and emails.
- **H3, own domains**, such as `app.reseller.com`.

**Open decision for H2: who collects the clients' money.** Recommended (not confirmed): the reseller does. Client usage is taken
from the reseller's wallet at our price, and the reseller bills its clients itself from a usage report at its own price.
The client never sees our price or the margin. When the reseller's wallet is empty all its clients stop, so warn at 20% and
5% and allow a small overdraft set per reseller. The other option is that clients pay us and we pay the reseller its share.
