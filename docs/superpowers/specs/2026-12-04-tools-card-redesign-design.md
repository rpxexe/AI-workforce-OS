# Tools card redesign (employee "Knowledge & tools" tab)

## Why
The Tools card lists 17 tools in one flat column. Each row shows the description the AI reads
(long, technical: "Identify the booking by eventId…"), raw permission codes (`calendar:write`),
and settings inline. A business owner cannot scan it or tell what is on. The owner confirmed all
of this from a screenshot.

## Goals
- Scannable: tools grouped by what they are for, with how many are on.
- Understandable: a short plain-language name and one-line description per tool.
- Compact: settings shown only when asked for.

## Non-goals
- No change to what tools do, their grants, the API, or the AI-facing `title`/`description`.
- No new tab, no picker dialog (approaches B and C were not chosen).
- No change to the Knowledge card.

## Anti-goals
- Hiding a tool's settings so well that a required setting (e.g. SMS phone number) is missed.
- Any non-shadcn markup, hard-coded colours, or another UI library.

## Approaches
- **A. Grouped list (chosen).** Same card, tools in collapsible groups, compact rows, settings
  behind a per-row toggle. Smallest change; fixes every problem seen.
- B. "On" list + "Add tools" dialog + settings side sheet. Cleanest, but a bigger rebuild and the
  off tools are hidden.
- C. Separate Tools tab with a two-column grid. Most room, but changes the tab bar.

## Design
- **Header:** "Tools", subtitle, and "N of 17 on" next to the existing Save button.
- **Groups** (collapsible, shadcn `Collapsible`; header shows group name and "x on"):
  - Calendar: book meetings, check availability, reschedule, cancel
  - Customers & leads: look up, update, add note, add task, capture lead
  - Messages: email, SMS, WhatsApp
  - Phone calls: schedule callback, end call
  - Automations & integrations: start workflow, HTTP request, webhook
  Groups with at least one tool on start open; others start closed. If a group has a validation
  error after Save, it opens.
- **Row** (shadcn `Item`): lucide icon, plain name, one-line plain description, the switch.
  Permission codes move into a `Tooltip` on an info icon. When the tool is on and has settings,
  a small "Settings" ghost button toggles the settings panel under the row (`Collapsible`).
  A tool that was just switched on and has required settings opens its panel automatically.
- **Copy** lives in the dashboard as a map keyed by `ToolName` (label, blurb, group, icon), so the
  AI-facing catalog text is untouched. Unknown future tools fall back to the catalog `title` and
  land in an "Other" group.
- **Errors** keep today's behaviour (one message per tool), shown under that tool's row.

## Left to the builder
Exact wording of the 17 labels/blurbs (plain, under ~70 characters), icon choice, spacing.
