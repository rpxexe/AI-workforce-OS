// The emails the platform sends, as HTML with a plain-text part beside it:
//   customerEmail: what an AI employee writes to a customer (send_email tool, workflow Message steps).
//   handoffEmail: tells the escalation contact a conversation was handed to people, and reminds them when nobody took it.
//   meetingReminderEmail: reminds the attendee of a meeting an employee booked.
//   demoTeamEmail, demoConfirmationEmail: a demo booked on the public /demo page, to the team and to the visitor.
// Email clients ignore <style> blocks and much of modern CSS, so the layout is tables with inline styles, 560px wide,
// light only. Inside style="…" attributes only single quotes: a double quote ends the attribute and Gmail drops the rest.
// Colors here are the email's own palette (no app theme reaches an inbox).

const C = {
  page: "#f4f4f5",
  card: "#ffffff",
  border: "#e4e4e7",
  soft: "#fafafa",
  ink: "#18181b",
  body: "#3f3f46",
  muted: "#71717a",
  faint: "#a1a1aa",
  amber: "#b45309",
  amberBg: "#fffbeb",
  amberLine: "#f59e0b",
  red: "#b91c1c",
  redBg: "#fef2f2",
  redLine: "#ef4444",
  blue: "#1d4ed8",
  blueBg: "#eff6ff",
  blueLine: "#3b82f6",
};
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Bold, italics, inline code and http(s) links on already-escaped text (the same rules as the web chat widget). */
const inline = (s: string) =>
  escape(s)
    .replace(/`([^`]+)`/g, `<code style="font-family:ui-monospace,Menlo,monospace;font-size:13px;background:${C.page};padding:1px 5px;border-radius:4px;">$1</code>`)
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a: string | undefined, b: string | undefined) => `<strong style="color:${C.ink};">${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|\W)_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, `<a href="$2" style="color:${C.ink};text-decoration:underline;">$1</a>`);

/**
 * The Markdown a model writes (paragraphs, lists, headings shown bold, the inline marks) as email-safe HTML.
 * shortcut: a copy of the widget's renderer (apps/api/src/channels/widget.js, plain JS that cannot import); no tables.
 */
export function markdownToEmailHtml(text: string) {
  const p = `margin:0 0 14px;`;
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p style="${p}">${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const kind = item[1] ? "ul" : "ol";
      if (list !== kind) {
        closeList();
        out.push(kind === "ol" ? `<ol start="${Number(item[2])}" style="${p}padding-left:22px;">` : `<ul style="${p}padding-left:22px;">`);
        list = kind;
      }
      out.push(`<li style="margin:0 0 6px;">${inline(item[3] ?? "")}</li>`);
    } else if (heading) {
      flush();
      closeList();
      out.push(`<p style="${p}font-weight:600;color:${C.ink};">${inline(heading[1] ?? "")}</p>`);
    } else if (!line.trim()) flush();
    else {
      closeList();
      para.push(line);
    }
  }
  flush();
  closeList();
  return out.join("");
}

/** Plain text for the text/plain part: the Markdown marks a reader would see as noise, removed. */
const plain = (text: string) =>
  text
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a: string | undefined, b: string | undefined) => a ?? b ?? "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "");

/**
 * The card every email sits in: a colored stripe on top (what kind of email it is), the sender's mark, the content,
 * and a footer under the card.
 */
function layout({ preheader, accent, header, content, footer }: { preheader: string; accent: string; header: string; content: string; footer: string }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title></title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escape(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-top:4px solid ${accent};border-radius:14px;font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding:22px 32px 18px;">${header}</td></tr>
<tr><td style="padding:0 32px;"><div style="height:1px;line-height:1px;background:${C.border};">&nbsp;</div></td></tr>
<tr><td style="padding:28px 32px 18px;font-family:${FONT};font-size:15px;line-height:1.6;color:${C.body};">${content}</td></tr>
</table>
</td></tr>
<tr><td style="padding:20px 32px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.faint};text-align:center;">${footer}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/** The sender's mark: a rounded square with the initial (a div with line-height, which every client centers), and the name. */
const brand = (name: string, sub?: string) => {
  const initial = escape((name.trim()[0] ?? "?").toUpperCase());
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" style="width:40px;vertical-align:middle;"><div style="width:40px;height:40px;line-height:40px;border-radius:10px;background:${C.ink};color:#ffffff;font-family:${FONT};font-size:17px;font-weight:700;text-align:center;">${initial}</div></td>
<td style="padding-left:12px;vertical-align:middle;font-family:${FONT};"><div style="font-size:16px;font-weight:700;color:${C.ink};line-height:1.3;">${escape(name)}</div>${
    sub ? `<div style="font-size:12px;color:${C.muted};line-height:1.4;">${escape(sub)}</div>` : ""
  }</td></tr></table>`;
};

/** A button that survives Gmail and Outlook: the color is the cell's bgcolor, the link only carries text and padding. */
const button = (href: string, label: string, color: string = C.ink) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px;"><tr>
<td bgcolor="${color}" style="background:${color};border-radius:10px;"><a href="${escape(href)}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:10px;">${escape(label)}</a></td>
</tr></table>`;

const pill = (label: string, fg: string, bg: string) =>
  `<span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:700;letter-spacing:0.2px;">${escape(label)}</span>`;

/** Label and value rows, the label column narrow and muted. */
const details = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-collapse:collapse;">${rows
    .map(
      ([label, value], i) =>
        `<tr><td style="padding:10px 0;width:110px;font-size:13px;color:${C.muted};vertical-align:top;${i ? `border-top:1px solid ${C.border};` : ""}">${label}</td><td style="padding:10px 0;font-size:14px;color:${C.ink};font-weight:500;${i ? `border-top:1px solid ${C.border};` : ""}">${value}</td></tr>`,
    )
    .join("")}</table>`;

const signature = (employeeName: string | undefined, organizationName: string) =>
  `<p style="margin:10px 0 14px;color:${C.body};">${escape(employeeName ?? organizationName)}${
    employeeName ? `<br><span style="color:${C.muted};font-size:14px;">${escape(organizationName)}</span>` : ""
  }</p>`;

const sentBy = (employeeName: string | undefined, organizationName: string) =>
  employeeName ? `Sent by ${employeeName}, the AI assistant of ${organizationName}.` : `Sent by ${organizationName}.`;

export type RenderedEmail = { subject: string; text: string; html: string };

/** An AI employee's email to a customer: the organization's mark, the message, the employee's signature. */
export function customerEmail({ subject, body, employeeName, organizationName }: { subject: string; body: string; employeeName?: string; organizationName: string }): RenderedEmail {
  const footer = sentBy(employeeName, organizationName);
  return {
    subject,
    text: `${plain(body)}\n\n${employeeName ?? organizationName}${employeeName ? `\n${organizationName}` : ""}\n\n--\n${footer}`,
    html: layout({
      preheader: body.replace(/[*_#`>\-[\]()]/g, "").replace(/\s+/g, " ").slice(0, 140),
      accent: C.ink,
      header: brand(organizationName),
      content: `${markdownToEmailHtml(body)}${signature(employeeName, organizationName)}`,
      footer: escape(footer),
    }),
  };
}

/**
 * Why a conversation was handed over, as one line: the trigger's label, then the reason unless it only repeats it
 * ("Customer asked for a person" and "The customer asked for a person" read as one).
 */
export function handoffWhy(label: string, reason: string) {
  const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9 ]/g, "").trim();
  const r = reason.trim();
  if (!r || norm(r) === norm(label) || norm(label).includes(norm(r))) return label;
  if (norm(r).includes(norm(label))) return r;
  return `${label}. ${r}`;
}

type Handoff = {
  employeeName: string;
  /** Why it was handed over (see handoffWhy). */
  why: string;
  inboxUrl: string;
  customerName?: string | null;
  channel?: string | null;
  /** The customer's last message before the handover. */
  lastMessage?: string | null;
  /** Set for the reminder: minutes nobody has taken it. */
  waitingMinutes?: number;
};

/** To the escalation contact: a conversation was handed to people (or, as a reminder, is still waiting). */
export function handoffEmail(h: Handoff): RenderedEmail {
  const reminder = h.waitingMinutes !== undefined;
  const tone = reminder ? { fg: C.red, bg: C.redBg, line: C.redLine, label: "Still waiting" } : { fg: C.amber, bg: C.amberBg, line: C.amberLine, label: "Handover" };
  const title = reminder ? `Nobody has taken this conversation for ${h.waitingMinutes} minutes` : `${h.employeeName} handed a conversation to your team`;
  const subject = reminder ? `Still waiting: a conversation ${h.employeeName} handed to your team` : `${h.employeeName} handed a conversation to your team`;
  const lead = reminder
    ? "The customer is still waiting for someone from your team to reply."
    : "The AI has stopped answering. The customer is waiting for someone from your team.";
  const rows: [string, string][] = [
    ...(h.customerName ? ([["Customer", escape(h.customerName)]] as [string, string][]) : []),
    ...(h.channel ? ([["Channel", escape(h.channel)]] as [string, string][]) : []),
    ["Employee", escape(h.employeeName)],
  ];
  const who = h.customerName ?? "The customer";
  const quote = h.lastMessage
    ? `<p style="margin:0 0 8px;font-size:13px;color:${C.muted};">${escape(who)} wrote</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;"><tr><td bgcolor="${C.page}" style="background:${C.page};border-radius:4px 16px 16px 16px;padding:12px 16px;font-size:15px;line-height:1.5;color:${C.ink};">${escape(h.lastMessage.slice(0, 500)).replace(/\n/g, "<br>")}</td></tr></table>`
    : "";
  const content = `<p style="margin:0 0 14px;">${pill(tone.label, tone.fg, tone.bg)}</p>
<h1 style="margin:0 0 8px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:${C.ink};">${escape(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;color:${C.muted};">${escape(lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;"><tr><td bgcolor="${tone.bg}" style="background:${tone.bg};border-left:4px solid ${tone.line};border-radius:6px;padding:12px 16px;font-size:14px;line-height:1.5;color:${C.ink};"><strong>Why:</strong> ${escape(h.why)}</td></tr></table>
${details(rows)}${quote}${button(h.inboxUrl, reminder ? "Take it now" : "Open in inbox")}`;
  const text = [
    title,
    lead,
    "",
    `Why: ${h.why}`,
    h.customerName ? `Customer: ${h.customerName}` : null,
    h.channel ? `Channel: ${h.channel}` : null,
    `Employee: ${h.employeeName}`,
    h.lastMessage ? `\n${who} wrote:\n${h.lastMessage.slice(0, 500)}` : null,
    "",
    `Open it in the inbox: ${h.inboxUrl}`,
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
  return {
    subject,
    text,
    html: layout({
      preheader: `${title}. ${h.why}`,
      accent: tone.line,
      header: brand("Avoxbot", "Team notification"),
      content,
      footer: `You get this because you are the handoff contact for ${escape(h.employeeName)}. Change it in the employee's Escalation settings.`,
    }),
  };
}

/** "Thursday, 4 December 2026 at 15:00" in the meeting's own time zone (the one it was booked in). */
const meetingTime = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
const part = (at: Date, timeZone: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o }).format(at);

/** To the attendee, some time before a meeting an AI employee booked: a date tile, when, how long, what it is about. */
export function meetingReminderEmail(m: {
  title: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  attendeeName?: string | null;
  notes?: string | null;
  employeeName?: string;
  organizationName: string;
}): RenderedEmail {
  const when = meetingTime(m.startsAt, m.timezone);
  const minutes = Math.round((m.endsAt.getTime() - m.startsAt.getTime()) / 60_000);
  const greeting = m.attendeeName ? `Hi ${m.attendeeName},` : "Hello,";
  const lead = `This is a reminder of your upcoming meeting with ${m.organizationName}.`;
  const tz = { timeZone: m.timezone } as const;
  const range = `${part(m.startsAt, m.timezone, { hour: "2-digit", minute: "2-digit", hour12: false })}–${part(m.endsAt, m.timezone, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  const tile = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.border};border-radius:12px;"><tr><td width="72" style="width:72px;text-align:center;font-family:${FONT};">
<div style="background:${C.blueLine};color:#ffffff;font-size:12px;font-weight:700;letter-spacing:1px;padding:5px 0;border-radius:11px 11px 0 0;">${escape(part(m.startsAt, m.timezone, { month: "short" }).toUpperCase())}</div>
<div style="font-size:30px;font-weight:700;line-height:1;color:${C.ink};padding:8px 0 2px;">${escape(part(m.startsAt, m.timezone, { day: "numeric" }))}</div>
<div style="font-size:12px;color:${C.muted};padding:0 0 8px;">${escape(new Intl.DateTimeFormat("en-GB", { ...tz, weekday: "short" }).format(m.startsAt))}</div>
</td></tr></table>`;
  const summary = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;"><tr>
<td width="74" style="width:74px;vertical-align:top;">${tile}</td>
<td style="padding-left:18px;vertical-align:middle;font-family:${FONT};">
<div style="font-size:19px;font-weight:700;line-height:1.3;color:${C.ink};">${escape(m.title)}</div>
<div style="font-size:15px;color:${C.body};padding-top:4px;">${escape(range)} · ${minutes} minutes</div>
<div style="font-size:13px;color:${C.muted};padding-top:2px;">${escape(m.timezone.replaceAll("_", " "))}</div>
</td></tr></table>`;
  const rows: [string, string][] = [
    ["When", escape(when)],
    ["Duration", `${minutes} minutes`],
    ...(m.notes ? ([["Notes", escape(m.notes)]] as [string, string][]) : []),
  ];
  const content = `<p style="margin:0 0 14px;">${pill("Meeting reminder", C.blue, C.blueBg)}</p>
<p style="margin:0 0 6px;font-size:15px;color:${C.ink};">${escape(greeting)}</p>
<p style="margin:0 0 22px;">${escape(lead)}</p>
${summary}${details(rows)}
<p style="margin:0 0 14px;">If you can't make it, please let us know so we can find another time.</p>
${signature(m.employeeName, m.organizationName)}`;
  const footer = sentBy(m.employeeName, m.organizationName);
  return {
    subject: `Reminder: ${m.title}, ${when}`,
    text: [
      greeting,
      "",
      lead,
      "",
      m.title,
      `When: ${when} (${m.timezone})`,
      `Duration: ${minutes} minutes`,
      m.notes ? `Notes: ${m.notes}` : null,
      "",
      "If you can't make it, please let us know so we can find another time.",
      "",
      m.employeeName ?? m.organizationName,
      m.employeeName ? m.organizationName : null,
      "",
      "--",
      footer,
    ]
      .filter((l): l is string => l !== null)
      .join("\n"),
    html: layout({ preheader: `${m.title}: ${when}`, accent: C.blueLine, header: brand(m.organizationName), content, footer: escape(footer) }),
  };
}

type DemoBooking = { name: string; email: string; company: string; phone: string | null; teamSize: string; useCase: string | null; startsAt: Date; timezone: string };
const demoEnd = (d: DemoBooking, minutes: number) => new Date(d.startsAt.getTime() + minutes * 60_000);

/** To the team: who booked, when (in the visitor's zone and the team's), and what they want to see. */
export function demoTeamEmail(d: DemoBooking & { minutes: number; teamTimezone: string; adminUrl: string }): RenderedEmail {
  const when = meetingTime(d.startsAt, d.timezone);
  const teamWhen = meetingTime(d.startsAt, d.teamTimezone);
  const rows: [string, string][] = [
    ["Name", escape(d.name)],
    ["Email", `<a href="mailto:${escape(d.email)}" style="color:${C.ink};">${escape(d.email)}</a>`],
    ["Company", escape(d.company)],
    ...(d.phone ? ([["Phone", escape(d.phone)]] as [string, string][]) : []),
    ["Team size", escape(d.teamSize)],
    ["When", `${escape(teamWhen)} (${escape(d.teamTimezone)})<br><span style="color:${C.muted};font-size:13px;">${escape(when)} for them (${escape(d.timezone)})</span>`],
    ["Duration", `${d.minutes} minutes`],
    ...(d.useCase ? ([["Wants to see", escape(d.useCase).replace(/\n/g, "<br>")]] as [string, string][]) : []),
  ];
  const title = `${d.name} from ${d.company} booked a demo`;
  const content = `<p style="margin:0 0 14px;">${pill("New demo", C.blue, C.blueBg)}</p>
<h1 style="margin:0 0 8px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:${C.ink};">${escape(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;color:${C.muted};">Send them a calendar invite with the meeting link for this time.</p>
${details(rows)}${button(d.adminUrl, "All demo requests")}`;
  return {
    subject: `Demo: ${d.company}, ${teamWhen}`,
    text: [
      title,
      "",
      `Name: ${d.name}`,
      `Email: ${d.email}`,
      `Company: ${d.company}`,
      d.phone ? `Phone: ${d.phone}` : null,
      `Team size: ${d.teamSize}`,
      `When: ${teamWhen} (${d.teamTimezone}); ${when} for them (${d.timezone})`,
      `Duration: ${d.minutes} minutes`,
      d.useCase ? `\nWants to see:\n${d.useCase}` : null,
      "",
      `All demo requests: ${d.adminUrl}`,
    ]
      .filter((l): l is string => l !== null)
      .join("\n"),
    html: layout({ preheader: `${teamWhen}. ${d.email}`, accent: C.blueLine, header: brand("Avoxbot", "Team notification"), content, footer: "Sent when someone books a demo on the website." }),
  };
}

/** To the visitor: their booked time in their own zone; the invite follows from the team. */
export function demoConfirmationEmail(d: DemoBooking & { minutes: number; contactEmail: string | null }): RenderedEmail {
  const when = meetingTime(d.startsAt, d.timezone);
  const range = `${part(d.startsAt, d.timezone, { hour: "2-digit", minute: "2-digit", hour12: false })}–${part(demoEnd(d, d.minutes), d.timezone, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  const greeting = `Hi ${d.name},`;
  const lead = "Thanks for booking a demo of Avoxbot. We will send a calendar invite with the meeting link shortly.";
  const content = `<p style="margin:0 0 14px;">${pill("Demo booked", C.blue, C.blueBg)}</p>
<p style="margin:0 0 6px;font-size:15px;color:${C.ink};">${escape(greeting)}</p>
<p style="margin:0 0 22px;">${escape(lead)}</p>
${details([
  ["When", escape(when)],
  ["Time", `${escape(range)} (${escape(d.timezone.replaceAll("_", " "))})`],
  ["Duration", `${d.minutes} minutes`],
])}
${d.contactEmail ? `<p style="margin:0 0 14px;">Need another time? Write to <a href="mailto:${escape(d.contactEmail)}" style="color:${C.ink};">${escape(d.contactEmail)}</a> and we will move it.</p>` : ""}
<p style="margin:10px 0 14px;color:${C.body};">The Avoxbot team</p>`;
  return {
    subject: `Your Avoxbot demo, ${when}`,
    text: [greeting, "", lead, "", `When: ${when}`, `Time: ${range} (${d.timezone})`, `Duration: ${d.minutes} minutes`, "", ...(d.contactEmail ? [`Need another time? Write to ${d.contactEmail} and we will move it.`, ""] : []), "The Avoxbot team"].join("\n"),
    html: layout({ preheader: `${when}. A calendar invite follows.`, accent: C.blueLine, header: brand("Avoxbot"), content, footer: "You get this because you booked a demo on the Avoxbot website." }),
  };
}
