// The email templates: Markdown from the model rendered safely, plain-text parts kept, the handover's details shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { reminderAt } from "@workforce/tools";
import { customerEmail, handoffEmail, handoffWhy, markdownToEmailHtml, meetingReminderEmail } from "./email-templates.ts";

test("customer email: Markdown becomes formatting, nothing from the model becomes HTML, the text part stays readable", () => {
  const body = "Hi Priya,\n\nYour visit is booked:\n\n1. **Date:** 4 December\n2. **Time:** 3 PM\n\n<script>alert(1)</script> [Map](https://maps.example/x?a=1&b=2)";
  const email = customerEmail({ subject: "Your site visit", body, employeeName: "Ava", organizationName: "Avodah Realty" });
  assert.match(email.html, /<ol start="1"[^>]*><li[^>]*><strong[^>]*>Date:<\/strong> 4 December<\/li>/);
  assert.ok(!email.html.includes("<script") && !email.html.includes("**"));
  assert.match(email.html, /href="https:\/\/maps\.example\/x\?a=1&#38;b=2"/);
  assert.match(email.html, /Sent by Ava, the AI assistant of Avodah Realty\./);
  assert.ok(!email.text.includes("**"));
  assert.match(email.text, /Map \(https:\/\/maps\.example\/x\?a=1&b=2\)/);
  assert.match(email.text, /Ava\nAvodah Realty/);
  assert.equal(markdownToEmailHtml("1. a\n\n2. b").match(/<ol/g)?.length, 1);
});

test("handover email: why, customer, channel, last message and the inbox link; the reminder says how long", () => {
  const h = { employeeName: "Ava", why: "Customer asked for a person. Wants a refund", inboxUrl: "https://app.example/conversations/c1", customerName: "Priya <b>", channel: "WhatsApp", lastMessage: "Can I talk to someone?" };
  const first = handoffEmail(h);
  assert.equal(first.subject, "Ava handed a conversation to your team");
  assert.match(first.html, />Handover</);
  assert.match(first.html, /Priya &#60;b&#62;/);
  assert.match(first.html, /href="https:\/\/app\.example\/conversations\/c1"[^>]*>Open in inbox</);
  assert.match(first.text, /Why: Customer asked for a person\. Wants a refund\nCustomer: Priya <b>\nChannel: WhatsApp/);
  const reminder = handoffEmail({ ...h, waitingMinutes: 15 });
  assert.match(reminder.subject, /^Still waiting/);
  assert.match(reminder.html, /Nobody has taken this conversation for 15 minutes/);
  assert.match(reminder.html, />Take it now</);
});

test("meeting reminder: the time in the meeting's own zone, the details, and when a reminder is set at all", () => {
  const startsAt = new Date("2026-12-04T09:30:00Z");
  const email = meetingReminderEmail({ title: "Site visit", startsAt, endsAt: new Date("2026-12-04T10:00:00Z"), timezone: "Asia/Kolkata", attendeeName: "Priya", employeeName: "Ava", organizationName: "Avodah Realty" });
  assert.equal(email.subject, "Reminder: Site visit, Friday, 4 December 2026 at 15:00");
  assert.match(email.html, /Hi Priya,/);
  assert.match(email.html, />30 minutes</);
  assert.match(email.text, /When: Friday, 4 December 2026 at 15:00 \(Asia\/Kolkata\)/);
  const now = startsAt.getTime() - 3 * 3_600_000;
  assert.deepEqual(reminderAt(startsAt, "p@example.com", 60, now), new Date(startsAt.getTime() - 3_600_000));
  assert.equal(reminderAt(startsAt, undefined, 60, now), null, "no email to send it to");
  assert.equal(reminderAt(startsAt, "p@example.com", 0, now), null, "reminders off");
  assert.equal(reminderAt(startsAt, "p@example.com", 1440, now), null, "the reminder time already passed");
});

test("no double quote inside a style attribute (Gmail drops the rest of it), and the handover reason is not repeated", () => {
  const html = [
    customerEmail({ subject: "s", body: "b", organizationName: "O" }).html,
    handoffEmail({ employeeName: "Ava", why: "w", inboxUrl: "https://x.example" }).html,
    meetingReminderEmail({ title: "t", startsAt: new Date(), endsAt: new Date(), timezone: "UTC", organizationName: "O" }).html,
  ].join("");
  for (const [, style] of html.matchAll(/style="([^"]*)"/g)) assert.ok(!style?.includes("'Segoe UI'") || style.includes("font-family"), style);
  assert.ok(!/style="[^"]*"Segoe/.test(html));
  assert.equal(handoffWhy("Customer asked for a person", "The customer asked for a person"), "Customer asked for a person");
  assert.equal(handoffWhy("Customer asked for a person", "Wants a refund"), "Customer asked for a person. Wants a refund");
  assert.equal(handoffWhy("Low confidence", ""), "Low confidence");
});
