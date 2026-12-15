/* global document, window, localStorage, sessionStorage, fetch, TextDecoderStream, URL, setInterval, clearInterval, setTimeout, matchMedia */
// The web chat widget, served at /widget.js and embedded with:
//   <script src="https://<api>/widget.js" data-key="wc_..." async></script>
// Optional attributes: data-customer + data-customer-hash (a visitor the website vouches for),
// data-open="true" (open on load). window.WorkforceChat has open(), close() and identify(customer, hash).
// Plain JavaScript with no build step; everything lives in a shadow root so the host page's CSS cannot reach it.
// The look (colors, corner, icon, intro, title, starter questions) comes from the channel's Customize settings,
// GET /chat/:key/config; the dashboard's preview passes unsaved ones as data-look instead.
(function () {
  const script = document.currentScript;
  if (!script || !script.dataset.key) return;
  const key = script.dataset.key;
  const api = new URL(script.src).origin;
  const storeKey = `workforce-chat:${key}:visitor`;
  const introKey = `workforce-chat:${key}:intro`;
  let identity = script.dataset.customer ? { customer: script.dataset.customer, customerHash: script.dataset.customerHash } : null;
  let session = null;
  let busy = false;
  let isOpen = false;
  // While a person from the team has the conversation, their messages are fetched every few seconds.
  const POLL_MS = 2500;
  /** The person answering, as the API reports it (first name), once they have written or typed. */
  let agentName = null;
  let pollTimer = null;
  let lastSeen = new Date(0).toISOString();
  /** Customize settings and the employee's name, once loaded. */
  let look = {};
  let employeeName = null;
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Styled after the dashboard's chat (shadcn/ui neutral theme): the visitor's turn is a bubble on the right, the AI
  // answers in plain text, a person from the team in an outlined bubble, and a divider marks each switch between them.
  // Motion: the button arrives as an "Ask …" pill that folds into the icon, the panel grows out of the button's corner,
  // the icons turn into each other, new messages slide in, and a reply that lands while closed badges and shakes the button.
  const css = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .wrap { --bg: #ffffff; --fg: #0a0a0a; --muted: #f5f5f5; --muted-fg: #737373; --border: #e5e5e5; --primary: #171717; --primary-fg: #fafafa; --ring: #a3a3a3; --err: #dc2626;
      --ease: cubic-bezier(.22, 1, .36, 1); }
    @media (prefers-color-scheme: dark) { .wrap:not(.light) { --bg: #0a0a0a; --fg: #fafafa; --muted: #262626; --muted-fg: #a3a3a3; --border: #262626; --primary: #e5e5e5; --primary-fg: #171717; --ring: #737373; --err: #f87171; } }
    .wrap.dark { --bg: #0a0a0a; --fg: #fafafa; --muted: #262626; --muted-fg: #a3a3a3; --border: #262626; --primary: #e5e5e5; --primary-fg: #171717; --ring: #737373; --err: #f87171; }
    button { font: inherit; cursor: pointer; }
    button:focus-visible, textarea:focus-visible { outline: 3px solid color-mix(in srgb, var(--ring) 50%, transparent); outline-offset: 2px; }
    svg { flex-shrink: 0; }

    .launcher { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; min-width: 52px; height: 52px; padding: 0; border: 0; border-radius: 26px;
      display: flex; align-items: center; justify-content: center; background: var(--primary); color: var(--primary-fg);
      box-shadow: 0 1px 2px rgb(0 0 0 / .12), 0 8px 24px rgb(0 0 0 / .14); transition: transform .2s var(--ease), opacity .3s ease; }
    .launcher:hover { transform: scale(1.06); }
    .launcher:active { transform: scale(.94); }
    /* Hidden until the saved look has loaded, so it never shows the default color or corner first. */
    .wrap:not(.ready) .launcher { opacity: 0; transform: translateY(14px) scale(.7); pointer-events: none; visibility: hidden; }
    .wrap:not(.ready) .panel { visibility: hidden; }
    /* The intro: the label types in letter by letter, a sheen crosses the pill, then the pill folds into the round button. */
    .label { max-width: 0; overflow: hidden; white-space: nowrap; opacity: 0; font-size: 15px; font-weight: 500; line-height: 1; letter-spacing: -.01em;
      transition: max-width .55s cubic-bezier(.65, 0, .35, 1), padding .55s cubic-bezier(.65, 0, .35, 1), opacity .25s ease; }
    .intro .label { max-width: 240px; padding: 0 22px; opacity: 1; }
    .ch { display: inline-block; white-space: pre; }
    .intro .ch { animation: type .35s var(--ease) backwards; animation-delay: calc(.3s + var(--i) * 45ms); }
    @keyframes type { from { opacity: 0; transform: translateY(6px); filter: blur(2px); } }
    .intro .i-chat { opacity: 0; transform: rotate(-90deg) scale(.4); }
    .intro .launcher { overflow: hidden; }
    .intro .launcher::after { content: ""; position: absolute; inset: 0 auto 0 0; width: 45%; pointer-events: none;
      background: linear-gradient(100deg, transparent, color-mix(in srgb, var(--primary-fg) 30%, transparent), transparent);
      transform: translateX(-120%); animation: sheen .9s cubic-bezier(.45, 0, .55, 1) var(--sheen-delay, .9s) both; }
    @keyframes sheen { to { transform: translateX(260%); } }
    /* Both icons are always there, stacked: opening turns the chat icon out and the cross in, closing the reverse. */
    .icon { position: absolute; inset: 0; display: grid; place-items: center; transition: transform .3s var(--ease), opacity .2s ease; }
    .i-close { opacity: 0; transform: rotate(-90deg) scale(.4); }
    .is-open .i-chat { opacity: 0; transform: rotate(90deg) scale(.4); }
    .is-open .i-close { opacity: 1; transform: none; }
    .icon[hidden], .logo[hidden] { display: none; }
    .logo { display: block; object-fit: cover; border-radius: 50%; }
    .launcher .logo { width: 100%; height: 100%; }
    header .logo { width: 28px; height: 28px; flex-shrink: 0; }
    header .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .badge { position: absolute; top: -4px; right: -4px; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px; display: grid; place-items: center;
      background: var(--badge, #e5484d); color: var(--badge-fg, #fff); box-shadow: 0 0 0 2px var(--bg); font-size: 11px; font-weight: 600; line-height: 1; }
    .badge[hidden] { display: none; }

    /* Closed, the panel stays in the page (keeping its chat) but invisible and unfocusable. It grows out of the button's
       corner and shrinks back into it; only opacity and transform animate. */
    .panel { position: fixed; right: 20px; bottom: 84px; z-index: 2147483000; width: var(--w, 380px); max-width: calc(100vw - 32px); height: var(--h, 600px); max-height: calc(100vh - 108px);
      background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; display: flex; flex-direction: column;
      box-shadow: 0 1px 2px rgb(0 0 0 / .06), 0 12px 32px rgb(0 0 0 / .12);
      transform-origin: bottom right; opacity: 0; transform: translateY(10px) scale(.9); visibility: hidden; pointer-events: none;
      transition: opacity .15s ease-in, transform .18s cubic-bezier(.4, 0, 1, 1), visibility 0s .18s; }
    .panel.open { opacity: 1; transform: none; visibility: visible; pointer-events: auto;
      transition: opacity .2s ease-out, transform .32s cubic-bezier(.32, .72, 0, 1), visibility 0s; }
    .left .launcher { right: auto; left: 20px; }
    .left .panel { right: auto; left: 20px; transform-origin: bottom left; }
    .top .launcher { bottom: auto; top: 20px; }
    .top .panel { bottom: auto; top: 84px; transform-origin: top right; transform: translateY(-10px) scale(.9); }
    .top.left .panel { transform-origin: top left; }
    .top .panel.open { transform: none; }
    @media (max-width: 480px) {
      .launcher { right: 16px; bottom: 16px; }
      .left .launcher { right: auto; left: 16px; }
      .panel, .left .panel { left: 12px; right: 12px; bottom: 80px; width: auto; max-width: none; max-height: calc(100vh - 96px); }
      .top .launcher { top: 16px; }
      .top .panel { bottom: auto; top: 80px; }
    }

    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 12px 12px 20px; border-bottom: 1px solid var(--border); }
    header strong { font-size: 15px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .close { border: 0; background: transparent; color: var(--muted-fg); width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; }
    .close:hover { background: var(--muted); color: var(--fg); }
    header .actions { display: flex; align-items: center; gap: 4px; }
    .call[hidden], .callbar[hidden] { display: none; }
    .callbar { display: flex; align-items: center; gap: 8px; padding: 8px 12px 8px 20px; border-bottom: 1px solid var(--border); background: var(--muted); font-size: 13px; }
    .callbar .status { flex: 1; font-variant-numeric: tabular-nums; }
    .callbar button { border: 0; width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; background: var(--bg); color: var(--fg); border: 1px solid var(--border); }
    .callbar button[aria-pressed="true"] { background: var(--primary); color: var(--primary-fg); }
    .callbar .hangup { background: var(--err); color: #fff; border-color: var(--err); }
    .scroller { position: relative; flex: 1; min-height: 0; }
    .log { height: 100%; overflow-y: auto; overscroll-behavior: contain; padding: 24px 16px; display: flex; flex-direction: column; gap: 16px; font-size: 14px; line-height: 1.55;
      /* Same as the dashboard's message list: a thin bar that shows only on hover, room kept for it, and the bottom edge fading out. */
      scrollbar-width: thin; scrollbar-color: transparent transparent; scrollbar-gutter: stable; }
    .log.more { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent); }
    .log:hover { scrollbar-color: color-mix(in srgb, var(--muted-fg) 35%, transparent) transparent; }
    .msg { max-width: 85%; white-space: pre-wrap; overflow-wrap: anywhere; }
    .USER { align-self: flex-end; background: var(--bubble, var(--muted)); color: var(--bubble-fg, var(--fg)); padding: 8px 12px; border-radius: 12px; transform-origin: bottom right; }
    /* The AI's reply: a soft accent-tinted bubble, square at the corner it comes from. */
    .ASSISTANT { align-self: flex-start; max-width: 90%; transform-origin: top left; white-space: normal; padding: 10px 14px; border-radius: 4px 14px 14px 14px;
      background: color-mix(in oklch, var(--primary) 5%, var(--bg)); border: 1px solid color-mix(in oklch, var(--primary) 10%, var(--border)); }
    .AGENT { white-space: normal; }
    .msg p, .msg ul, .msg ol, .msg pre { margin: 0; }
    .msg > * + * { margin-top: 8px; }
    .msg ul, .msg ol { padding-left: 20px; }
    .msg li + li { margin-top: 3px; }
    .msg code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; background: var(--muted); padding: 1px 5px; border-radius: 4px; }
    .msg pre { padding: 10px 12px; background: var(--muted); border-radius: 8px; overflow-x: auto; white-space: pre; }
    .msg pre code { background: none; padding: 0; }
    .msg a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
    /* While the answer streams in, a caret blinks after the last word. */
    .streaming > :last-child:not(ul):not(ol):not(pre)::after, .streaming > ul:last-child > li:last-child::after, .streaming > ol:last-child > li:last-child::after {
      content: ""; display: inline-block; width: 7px; height: 14px; margin-left: 3px; vertical-align: -2px; border-radius: 1px; background: var(--primary); animation: caret 1s steps(2) infinite; }
    @keyframes caret { 50% { opacity: 0; } }
    /* A tool at work: a chip with a spinning icon and a light running across its label; on finishing the icon turns into a check or a cross. */
    .tool { align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px 5px 6px; border: 1px solid var(--border); border-radius: 999px;
      background: var(--bg); color: var(--muted-fg); font-size: 12.5px; line-height: 1.3; }
    .tool-icon { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; color: var(--primary); background: color-mix(in oklch, var(--primary) 12%, var(--bg)); }
    .tool.running .tool-icon svg { animation: spin .8s linear infinite; }
    .tool.running .tool-label { color: transparent; background: linear-gradient(90deg, var(--muted-fg) 35%, var(--fg) 50%, var(--muted-fg) 65%) 0 0 / 300% 100%;
      -webkit-background-clip: text; background-clip: text; animation: label-shine 1.6s linear infinite; }
    .tool.ok .tool-icon, .tool.failed .tool-icon { animation: check-pop .35s var(--ease); }
    .tool.failed .tool-icon { color: var(--err); background: color-mix(in oklch, var(--err) 12%, var(--bg)); }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes label-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
    @keyframes check-pop { from { transform: scale(.4); } 60% { transform: scale(1.15); } }
    .AGENT { align-self: flex-start; border: 1px solid var(--border); padding: 8px 12px; border-radius: 12px; transform-origin: bottom left; }
    /* Typing: three dots bouncing in turn inside the reply bubble. */
    .thinking { display: flex; align-items: center; gap: 4px; padding: 14px 16px; }
    .thinking span { width: 6px; height: 6px; border-radius: 50%; background: var(--muted-fg); animation: bounce 1.2s ease-in-out infinite both; }
    @keyframes bounce { 0%, 60%, 100% { transform: none; opacity: .4; } 30% { transform: translateY(-4px); opacity: 1; } }
    .typing-row span { animation: blink 1.2s infinite both; }
    .thinking span:nth-child(2), .typing-row span:nth-child(2) { animation-delay: 0.2s; }
    .thinking span:nth-child(3), .typing-row span:nth-child(3) { animation-delay: 0.4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: 0.2; } 40% { opacity: 1; } }
    .who { align-self: flex-start; margin-bottom: -12px; padding: 0 4px; color: var(--muted-fg); font-size: 12px; }
    .typing-row { align-self: flex-start; color: var(--muted-fg); font-size: 13px; }
    .typing-row[hidden] { display: none; }
    .checkpoint { display: flex; align-items: center; gap: 8px; color: var(--muted-fg); font-size: 12px; }
    .checkpoint::before, .checkpoint::after { content: ""; flex: 1; height: 1px; background: var(--border); }
    .note { align-self: center; color: var(--err); font-size: 13px; text-align: center; }
    .starters { display: flex; flex-wrap: wrap; gap: 8px; }
    .starter { border: 1px solid var(--border); background: var(--bg); color: var(--fg); border-radius: 8px; padding: 6px 12px; font-size: 13px; text-align: left; line-height: 1.4;
      box-shadow: 0 1px 2px rgb(0 0 0 / .05); transition: background-color .15s; }
    .starter:hover { background: var(--muted); }
    .to-end { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--border);
      background: var(--bg); color: var(--fg); display: grid; place-items: center; box-shadow: 0 2px 8px rgb(0 0 0 / 0.12); transition: opacity 0.2s, transform 0.2s; }
    .to-end[hidden] { display: grid; opacity: 0; pointer-events: none; transform: translate(-50%, 8px); }

    form { padding: 0 16px 16px; }
    /* Focus: an accent gradient on the border; busy: an accent light running along it and a faint sheen across the field.
       Both paint the 1px border only (field color in the padding box), so the text always stays readable. */
    .composer { position: relative; overflow: hidden; display: flex; align-items: flex-end; gap: 8px; border: 1px solid var(--border); border-radius: 12px; padding: 4px 4px 4px 14px;
      background: var(--bg); box-shadow: 0 1px 2px rgb(0 0 0 / .05); transition: border-color .3s, box-shadow .3s; }
    .composer:focus-within { border-color: transparent;
      background: linear-gradient(var(--bg), var(--bg)) padding-box,
        linear-gradient(120deg, var(--ring), color-mix(in oklch, var(--ring) 30%, var(--bg)) 45%, color-mix(in oklch, var(--ring) 30%, var(--bg)) 60%, var(--ring)) border-box;
      box-shadow: 0 6px 20px -8px color-mix(in oklch, var(--ring) 45%, transparent), 0 1px 2px rgb(0 0 0 / .05); }
    .composer.busy { border-color: transparent; background: linear-gradient(var(--bg), var(--bg)) padding-box, linear-gradient(90deg, var(--border) 40%, var(--ring) 50%, var(--border) 60%) border-box;
      background-size: 100% 100%, 300% 100%; animation: input-border 1.6s linear infinite; }
    @keyframes input-border { from { background-position: 0 0, 100% 0; } to { background-position: 0 0, 0% 0; } }
    .composer.busy::after { content: ""; position: absolute; inset: 0 auto 0 0; width: 40%; pointer-events: none;
      background: linear-gradient(90deg, transparent, color-mix(in oklch, var(--ring) 7%, transparent), transparent); animation: shimmer 1.6s cubic-bezier(.45, 0, .55, 1) infinite; }
    @keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
    textarea { flex: 1; resize: none; height: 36px; max-height: 128px; padding: 8px 0; border: 0; outline: 0; background: transparent; color: var(--fg); font-size: 14px; line-height: 20px; }
    textarea:focus-visible { outline: 0; }
    /* The placeholder: hints take turns, each sliding up into place (a native placeholder cannot animate). */
    .hint { position: absolute; inset: 0 48px 0 14px; display: flex; align-items: center; overflow: hidden; color: var(--muted-fg); font-size: 14px; pointer-events: none; }
    .hint[hidden] { display: none; }
    .hint span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; animation: rise .5s ease-out; }
    .send { width: 32px; height: 32px; margin-bottom: 1px; border: 0; border-radius: 8px; background: var(--primary); color: var(--primary-fg); display: grid; place-items: center;
      transition: opacity .15s, transform .15s; }
    .send:active { transform: scale(.9); }
    .send:disabled { opacity: 0.4; cursor: default; }

    /* New messages slide up into place; history restored on open appears at once. */
    .in { animation: msg-in .3s ease-out both; }
    @keyframes msg-in { from { opacity: 0; transform: translateY(12px) scale(.97); } }
    .starter { animation: pop .3s ease-out both; animation-delay: calc(300ms + var(--i) * 180ms); }
    @keyframes pop { from { opacity: 0; transform: translateY(8px) scale(.9); } }
    @keyframes rise { from { opacity: 0; transform: translateY(12px); } }
    .badge { animation: badge-pop .2s var(--ease); }
    @keyframes badge-pop { from { transform: scale(0); } }
    .shake { animation: shake .5s ease-in-out; }
    @keyframes shake { 15% { transform: rotate(-14deg); } 30% { transform: rotate(12deg); } 45% { transform: rotate(-9deg); } 60% { transform: rotate(6deg); } 75% { transform: rotate(-3deg); } }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; }
      .panel, .panel.open, .icon, .launcher, .label, .to-end { transition: none; }
    }
  `;

  /** A Lucide-style stroke icon. */
  const icon = (d, size, width = 2) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  // Chat button icons, chosen in the dashboard (same set as WIDGET_ICONS in @workforce/shared).
  const ICONS = {
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    bubble: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    chats: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    headset: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
    bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  };
  // Panel size (width, height) in px; the CSS caps it to the viewport. Same names as WIDGET_SIZES in @workforce/shared.
  const SIZES = { compact: [340, 480], standard: [380, 600], large: [440, 720] };
  const CLOSE = '<path d="M18 6 6 18M6 6l12 12"/>';
  const PHONE = '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>';
  const PHONE_OFF = '<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/><path d="m22 2-20 20"/>';
  const MIC = '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>';
  const MIC_OFF = '<path d="m2 2 20 20"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><path d="M12 19v3"/>';

  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}</style>
    <div class="wrap">
      <section class="panel" id="workforce-chat-panel" role="dialog" aria-label="Chat" aria-hidden="true">
        <header><span class="brand"><img class="logo" alt="" hidden><strong class="title">Chat</strong></span><span class="actions"><button type="button" class="close call" aria-label="Start a voice call" hidden>${icon(PHONE, 18)}</button><button type="button" class="close x" aria-label="Close chat">${icon(CLOSE, 18)}</button></span></header>
        <div class="callbar" hidden><span class="status" role="status"></span><button type="button" class="mute" aria-label="Mute microphone" aria-pressed="false">${icon(MIC, 16)}</button><button type="button" class="hangup" aria-label="End call">${icon(PHONE_OFF, 16)}</button></div>
        <div class="scroller">
          <div class="log" role="log" aria-live="polite"></div>
          <button type="button" class="to-end" aria-label="Scroll to the latest message" hidden>${icon('<path d="M12 5v14M19 12l-7 7-7-7"/>', 16)}</button>
        </div>
        <form><div class="composer"><textarea aria-label="Your message" maxlength="4000" rows="1"></textarea><span class="hint" aria-hidden="true"></span><button class="send" type="submit" aria-label="Send" disabled>${icon('<path d="m5 12 7-7 7 7M12 19V5"/>', 16, 1.75)}</button></div></form>
      </section>
      <button type="button" class="launcher" aria-label="Open chat" aria-expanded="false" aria-controls="workforce-chat-panel">
        <span class="label" aria-hidden="true"></span><span class="icon i-chat">${icon(ICONS.chat, 22, 1.5)}</span><span class="icon i-chat i-logo" hidden><img class="logo" alt=""></span><span class="icon i-close">${icon(CLOSE, 18, 1.5)}</span><span class="badge" hidden></span>
      </button>
    </div>`;
  const $ = (selector) => root.querySelector(selector);
  const wrap = $(".wrap");
  const panel = $(".panel");
  const launcher = $(".launcher");
  const badge = $(".badge");
  const log = $(".log");
  const input = $("textarea");
  const composer = $(".composer");
  const hint = $(".hint");
  const sendButton = $(".send");
  const toEnd = $(".to-end");
  /** Who answered last ("ASSISTANT" or "AGENT"), to mark each switch between the AI and a person. */
  let answerer = null;
  /** While history is put back on open: no slide-in. */
  let restoring = false;

  // Follow new messages only while the visitor is at the bottom; otherwise offer a button back down.
  const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  const scrollToEnd = (smooth) => log.scrollTo({ top: log.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  /** Shows the jump-down button and the bottom fade only while there is more below. */
  const edge = () => {
    toEnd.hidden = atEnd();
    log.classList.toggle("more", !toEnd.hidden);
  };
  log.addEventListener("scroll", edge);
  toEnd.addEventListener("click", () => scrollToEnd(true));
  const append = (el, before) => {
    const follow = atEnd();
    if (!restoring) el.classList.add("in");
    // New rows go before `before` (or the typing row), so "… is typing" always stays last.
    const ref = before || typingRow;
    log.insertBefore(el, ref && ref.parentNode === log ? ref : null);
    if (follow) scrollToEnd(false);
    edge();
    return el;
  };
  /** Grows the box with its text (up to 128px) and enables Send only when there is something to send. */
  const fit = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
    sendButton.disabled = busy || !input.value.trim();
    hint.hidden = Boolean(input.value);
  };
  input.addEventListener("input", fit);

  // The animated placeholder: "Write a message", then the starter questions, taking turns.
  let hintIndex = 0;
  const hints = () => ["Write a message", ...(look.suggestions || [])];
  const showHint = () => {
    const list = hints();
    hint.innerHTML = "<span></span>";
    hint.firstChild.textContent = list[hintIndex % list.length];
    input.setAttribute("aria-label", "Your message");
  };
  showHint();
  setInterval(() => {
    if (!isOpen || input.value || hints().length < 2 || reducedMotion()) return;
    hintIndex += 1;
    showHint();
  }, 3200);

  const read = (store, k) => {
    try {
      return store.getItem(k);
    } catch {
      return null;
    }
  };
  const write = (store, k, v) => {
    try {
      store.setItem(k, v);
    } catch {
      // Private mode: the visitor gets a new anonymous id next time, and the intro may play again.
    }
  };

  const checkpoint = (text, before) => {
    const el = document.createElement("div");
    el.className = "checkpoint";
    el.setAttribute("role", "note");
    el.textContent = text;
    append(el, before);
  };
  /** Records who is answering, with a divider when it switches between the AI and a person. */
  const answeredBy = (role, before) => {
    if (answerer && answerer !== role)
      checkpoint(role === "AGENT" ? `${agentName || "A person from our team"} joined` : "You are back with the assistant", before);
    answerer = role;
  };
  const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  /** Bold, italics, inline code and http(s) links, on text already escaped (so nothing from the model becomes HTML). */
  const inline = (s) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`)
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>")
      .replace(/(^|\W)_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  /**
   * The Markdown models write: paragraphs, line breaks, lists, headings (shown bold), code blocks and the inline marks.
   * shortcut: no tables or nested lists; render them if replies start using them.
   */
  const markdown = (text) => {
    const out = [];
    let list = null;
    let para = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
      para = [];
    };
    const closeList = () => {
      if (list) out.push(`</${list}>`);
      list = null;
    };
    text.split("```").forEach((part, i) => {
      if (i % 2) {
        flush();
        closeList();
        out.push(`<pre><code>${escapeHtml(part.replace(/^[^\n]*\n/, ""))}</code></pre>`);
        return;
      }
      for (const line of part.split("\n")) {
        const item = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/);
        const heading = line.match(/^#{1,6}\s+(.*)$/);
        if (item) {
          flush();
          const kind = item[1] ? "ul" : "ol";
          if (list !== kind) {
            closeList();
            // Numbered items split by blank lines keep counting from their own number.
            out.push(kind === "ol" ? `<ol start="${Number(item[2])}">` : "<ul>");
            list = kind;
          }
          out.push(`<li>${inline(item[3])}</li>`);
        } else if (heading) {
          flush();
          closeList();
          out.push(`<p><strong>${inline(heading[1])}</strong></p>`);
        } else if (!line.trim()) flush();
        else {
          closeList();
          para.push(line);
        }
      }
    });
    flush();
    closeList();
    return out.join("");
  };

  // What a visitor sees while the employee uses a tool: [running, done, failed], and the tool's icon.
  const TOOLS = {
    calendar_book_meeting: ["Booking a meeting", "Meeting booked", "Couldn't book the meeting"],
    send_email: ["Sending an email", "Email sent", "Couldn't send the email"],
    http_request: ["Looking that up", "Looked it up", "Couldn't look that up"],
    send_webhook: ["Updating our records", "Records updated", "Couldn't update our records"],
  };
  const TOOL_DEFAULT = ["Working on it", "Done", "Something went wrong"];
  const SPINNER = '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>';
  const CHECK = '<path d="M20 6 9 17l-5-5"/>';
  /** A chip saying which tool is running, spinning; placed before `before` (the dots bubble) when given. */
  const toolRow = (tool, before) => {
    const el = document.createElement("div");
    el.className = "tool running";
    el.setAttribute("role", "status");
    el.innerHTML = `<span class="tool-icon">${icon(SPINNER, 12, 2.5)}</span><span class="tool-label"></span>`;
    el.lastChild.textContent = `${(TOOLS[tool] || TOOL_DEFAULT)[0]}…`;
    return append(el, before || undefined);
  };
  const finishTool = (el, tool, status) => {
    const ok = status === "SUCCEEDED";
    el.className = `tool ${ok ? "ok" : "failed"}`;
    el.firstChild.innerHTML = icon(ok ? CHECK : CLOSE, 12, 2.5);
    el.lastChild.textContent = (TOOLS[tool] || TOOL_DEFAULT)[ok ? 1 : 2];
  };

  const bubble = (role, text) => {
    if (role === "ASSISTANT" || role === "AGENT") answeredBy(role);
    if (role === "AGENT") {
      const who = document.createElement("div");
      who.className = "who";
      who.textContent = agentName || "Our team";
      append(who, typingRow);
    }
    const el = document.createElement("div");
    el.className = `msg ${role}`;
    // The AI and the team write Markdown; the visitor's own text stays as typed.
    if (role === "USER") el.textContent = text;
    else el.innerHTML = markdown(text);
    return append(el, typingRow);
  };
  const note = (text) => {
    const el = document.createElement("div");
    el.className = "msg note";
    el.setAttribute("role", "alert");
    el.textContent = text;
    append(el);
  };
  /** Starter questions under the greeting, popping in one after another; gone once the visitor writes. */
  const starters = () => {
    const list = look.suggestions || [];
    if (list.length === 0) return;
    const row = document.createElement("div");
    row.className = "starters";
    list.forEach((q, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "starter";
      b.style.setProperty("--i", String(i));
      b.textContent = q;
      b.addEventListener("click", () => {
        input.value = q;
        fit();
        $("form").requestSubmit();
      });
      row.appendChild(b);
    });
    append(row);
  };
  const dropStarters = () => root.querySelector(".starters")?.remove();
  // "Sam is typing…" while the person answering writes; kept as the last row of the log.
  const typingRow = document.createElement("div");
  typingRow.className = "typing-row";
  typingRow.hidden = true;
  const showTyping = (on) => {
    if (on) {
      typingRow.textContent = `${agentName || "Our team"} is typing`;
      typingRow.insertAdjacentHTML("beforeend", "<span>.</span><span>.</span><span>.</span>");
      if (!typingRow.isConnected) log.appendChild(typingRow);
    }
    if (typingRow.hidden === !on) return;
    typingRow.hidden = !on;
    if (on && atEnd()) scrollToEnd(false);
  };

  // A reply while the visitor looks elsewhere: a chime, and the page title flashes until they come back.
  // While the panel is closed, the button also shows the count and shakes.
  const pageTitle = document.title;
  let unread = 0;
  let badgeCount = 0;
  let flashTimer = null;
  const chime = () => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 1320].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = ctx.currentTime + i * 0.12;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.15, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.3);
      });
      setTimeout(() => void ctx.close(), 800);
    } catch {
      // Audio blocked or unsupported: the title still flashes.
    }
  };
  const launcherLabel = () =>
    launcher.setAttribute(
      "aria-label",
      isOpen ? "Close chat" : badgeCount ? `Open chat, ${badgeCount} new ${badgeCount === 1 ? "reply" : "replies"}` : "Open chat",
    );
  const clearAttention = () => {
    unread = 0;
    clearInterval(flashTimer);
    flashTimer = null;
    document.title = pageTitle;
  };
  const attention = (count) => {
    if (!isOpen) {
      badgeCount += count;
      badge.textContent = badgeCount > 9 ? "9+" : String(badgeCount);
      badge.hidden = false;
      launcherLabel();
      launcher.classList.remove("shake");
      void launcher.offsetWidth; // restarts the shake for back-to-back replies
      launcher.classList.add("shake");
    }
    if (!document.hidden && isOpen) return;
    unread += count;
    chime();
    if (flashTimer) return;
    let on = false;
    flashTimer = setInterval(() => {
      on = !on;
      document.title = on ? `(${unread}) New message` : pageTitle;
    }, 1200);
  };
  launcher.addEventListener("animationend", (e) => {
    if (e.animationName === "shake") launcher.classList.remove("shake");
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isOpen) clearAttention();
  });

  const seen = (iso) => {
    if (iso && iso > lastSeen) lastSeen = iso;
  };
  const withPeople = (status) => status === "WAITING_FOR_HUMAN" || status === "HUMAN_ACTIVE";

  const stopPolling = () => {
    clearInterval(pollTimer);
    pollTimer = null;
  };
  const poll = async () => {
    if (!session) return;
    const res = await fetch(`${api}/chat/${encodeURIComponent(key)}/messages?after=${encodeURIComponent(lastSeen)}`, {
      headers: { authorization: `Bearer ${session.token}` },
    }).catch(() => null);
    if (!res || !res.ok) return;
    const data = await res.json();
    if (data.agent && data.agent.name) agentName = data.agent.name;
    showTyping(Boolean(data.agent && data.agent.typing) && data.messages.length === 0);
    for (const m of data.messages) {
      bubble(m.role, m.content);
      seen(m.createdAt);
    }
    if (data.messages.length > 0) attention(data.messages.length);
    if (!withPeople(data.status)) {
      showTyping(false);
      stopPolling();
    }
  };
  const startPolling = () => {
    if (pollTimer) return;
    checkpoint("Connecting you with a person from our team");
    pollTimer = setInterval(() => void poll(), POLL_MS);
  };

  const post = (path, body, token) =>
    fetch(`${api}/chat/${encodeURIComponent(key)}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    });
  const errorOf = async (res) => ((await res.json().catch(() => null)) || {}).error || `Something went wrong (${res.status}).`;

  const start = async () => {
    const res = await post("session", identity || { visitorId: read(localStorage, storeKey) || undefined });
    if (!res.ok) throw new Error(await errorOf(res));
    session = await res.json();
    if (session.visitorId) write(localStorage, storeKey, session.visitorId);
    $(".title").textContent = look.title || session.employee.name;
    log.textContent = "";
    answerer = null;
    agentName = null;
    typingRow.hidden = true;
    stopPolling();
    restoring = true;
    if (session.messages.length === 0) bubble("ASSISTANT", session.greeting);
    for (const m of session.messages) {
      bubble(m.role, m.content);
      seen(m.createdAt);
    }
    restoring = false;
    if (session.messages.length === 0) starters();
    if (withPeople(session.status)) startPolling();
  };

  const setOpen = (open, focus = true) => {
    isOpen = open;
    panel.classList.toggle("open", open);
    wrap.classList.toggle("is-open", open);
    wrap.classList.remove("intro");
    panel.setAttribute("aria-hidden", String(!open));
    launcher.setAttribute("aria-expanded", String(open));
    if (open) {
      badgeCount = 0;
      badge.hidden = true;
      if (!document.hidden) clearAttention();
    }
    launcherLabel();
    if (focus) (open ? input : launcher).focus();
  };
  const open = async (focus = true) => {
    setOpen(true, focus);
    if (!session)
      await start().catch((err) => {
        note(err.message);
      });
  };
  const close = () => setOpen(false);

  // Voice calls: the Call button is there only when the channel has calls on. The call itself is the browser's media stream
  // (voice-client.js, loaded on the first call); what is said shows in the chat as it happens.
  const callButton = $(".call");
  const callbar = $(".callbar");
  const muteButton = $(".mute");
  let voice = null;
  let callTimer = null;
  const clock = (since) => {
    const s = Math.floor((Date.now() - since) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const loadVoiceClient = () =>
    window.WorkforceVoice
      ? Promise.resolve()
      : new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = `${api}/voice-client.js`;
          s.onload = resolve;
          s.onerror = () => reject(new Error("Voice calls could not be loaded."));
          document.head.appendChild(s);
        });
  const callEnded = () => {
    clearInterval(callTimer);
    voice = null;
    callbar.hidden = true;
    callButton.hidden = false;
    muteButton.setAttribute("aria-pressed", "false");
    muteButton.innerHTML = icon(MIC, 16);
  };
  /** Set by Hang up while the call is still connecting: the setup stops at its next step. */
  let cancelled = false;
  const startCall = async () => {
    if (voice || callButton.hidden) return;
    cancelled = false;
    callButton.hidden = true;
    const status = $(".status");
    status.textContent = "Connecting...";
    callbar.hidden = false;
    let stream = null;
    try {
      await loadVoiceClient();
      // The microphone first: a refused one must not leave a call ringing on the server.
      stream = await window.WorkforceVoice.microphone();
      if (cancelled) throw new Error("cancelled");
      if (!session) await start();
      let res = await post("call", {}, session.token);
      if (res.status === 401) {
        // The session expired: start again and ask once more, like a message does.
        await start();
        res = await post("call", {}, session.token);
      }
      if (!res.ok) throw new Error(await errorOf(res));
      const call = await res.json();
      if (cancelled) throw new Error("cancelled");
      let since = null;
      voice = await window.WorkforceVoice.start({
        stream,
        streamUrl: call.streamUrl,
        callId: call.callId,
        token: call.token,
        onState: (state) => {
          if (state === "live") {
            since = Date.now();
            status.textContent = "0:00";
            callTimer = setInterval(() => (status.textContent = clock(since)), 1000);
          } else if (state === "ended") callEnded();
        },
        onLine: (line) => bubble(line.speaker === "CUSTOMER" ? "USER" : "ASSISTANT", line.text),
      });
      if (cancelled) voice.hangUp();
    } catch (err) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      callEnded();
      if (!cancelled) note(err && err.name === "NotAllowedError" ? "Allow microphone access to call." : err.message);
    }
  };
  callButton.addEventListener("click", () => void startCall());
  $(".hangup").addEventListener("click", () => (voice ? voice.hangUp() : (cancelled = true)));
  muteButton.addEventListener("click", () => {
    if (!voice) return;
    const on = muteButton.getAttribute("aria-pressed") !== "true";
    voice.mute(on);
    muteButton.setAttribute("aria-pressed", String(on));
    muteButton.innerHTML = icon(on ? MIC_OFF : MIC, 16);
  });

  const send = async (text) => {
    let res = await post("messages", { message: text }, session && session.token);
    if (res.status === 401) {
      // The session expired: start again (history comes back) and resend once.
      await start();
      dropStarters();
      bubble("USER", text);
      res = await post("messages", { message: text }, session.token);
    }
    if (!res.ok || !res.body) throw new Error(await errorOf(res));
    // Typing dots until the first words arrive; they do not count as the AI answering yet.
    const thinking = () => {
      const el = document.createElement("div");
      el.className = "msg ASSISTANT thinking";
      el.setAttribute("aria-label", "Typing");
      el.innerHTML = "<span></span><span></span><span></span>";
      return append(el);
    };
    let reply = thinking();
    let started = false;
    let replyText = "";
    /** The chip of the tool now running, finished when its result arrives. */
    let toolChip = null;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";
      for (const frame of frames) {
        if (!frame.startsWith("data: ")) continue;
        const event = JSON.parse(frame.slice(6));
        if (event.type === "text") {
          const follow = atEnd();
          if (!started) {
            answeredBy("ASSISTANT", reply);
            reply.className = "msg ASSISTANT streaming";
            reply.removeAttribute("aria-label");
          }
          // Text after a tool starts a new bubble; the runtime's paragraph break is not needed there.
          replyText += started ? event.text : event.text.replace(/^\n+/, "");
          reply.innerHTML = markdown(replyText);
          started = true;
          if (follow) scrollToEnd(false);
        } else if (event.type === "tool") {
          if (event.status === "running") {
            // The tool shows in order: after the text so far (which becomes its own bubble), before what comes next.
            if (started) {
              reply.classList.remove("streaming");
              reply = null;
            }
            toolChip = toolRow(event.tool, reply);
            if (!reply) {
              reply = thinking();
              started = false;
              replyText = "";
            }
          } else if (toolChip) {
            finishTool(toolChip, event.tool, event.status);
            toolChip = null;
          }
        } else if (event.type === "held") {
          // A person has the conversation: no AI reply; theirs arrives by polling.
          reply.remove();
          seen(event.message.createdAt);
          startPolling();
        } else if (event.type === "done") {
          reply.classList.remove("streaming");
          seen(event.messages[1].createdAt);
          // The visitor closed the chat while the answer was coming.
          if (!isOpen) attention(1);
          if (withPeople(event.conversation.status)) startPolling();
        } else if (event.type === "error") {
          if (toolChip) finishTool(toolChip, "", "FAILED");
          reply.remove();
          note(event.error);
        }
      }
    }
  };

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    composer.classList.add("busy");
    input.value = "";
    fit();
    try {
      if (!session) await start();
      dropStarters();
      bubble("USER", text);
      await send(text);
    } catch (err) {
      note(err.message);
      if (!input.value) input.value = text;
    } finally {
      busy = false;
      composer.classList.remove("busy");
      fit();
      if (isOpen) input.focus();
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("form").requestSubmit();
    }
  });
  launcher.addEventListener("click", () => (isOpen ? close() : open()));
  $(".x").addEventListener("click", close);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) close();
  });

  const HEX = /^#[0-9a-f]{6}$/i;
  /** Black or white, whichever reads better on the color (WCAG relative luminance). */
  const onColor = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111111" : "#ffffff";
  };
  /** Applies the Customize settings: corner, theme, colors (borders and soft text mixed from them), icon, title. */
  const applyLook = (a) => {
    const set = (k, v) => wrap.style.setProperty(k, v);
    wrap.classList.toggle("left", a.position === "left" || a.position === "top-left");
    wrap.classList.toggle("top", a.position === "top-right" || a.position === "top-left");
    wrap.classList.toggle("light", a.theme === "light");
    wrap.classList.toggle("dark", a.theme === "dark");
    if (HEX.test(a.color || "")) {
      set("--primary", a.color);
      set("--primary-fg", onColor(a.color));
      set("--ring", a.color);
    }
    const bg = HEX.test(a.background || "") ? a.background : null;
    const text = HEX.test(a.text || "") ? a.text : null;
    if (bg) {
      const ink = text || onColor(bg);
      set("--bg", bg);
      set("--border", `color-mix(in oklch, ${ink} 12%, ${bg})`);
      set("--muted", `color-mix(in oklch, ${ink} 6%, ${bg})`);
    }
    if (text) {
      set("--fg", text);
      set("--muted-fg", `color-mix(in oklch, ${text} 58%, ${bg || "var(--bg)"})`);
    }
    if (HEX.test(a.bubble || "")) {
      set("--bubble", a.bubble);
      set("--bubble-fg", onColor(a.bubble));
    }
    if (HEX.test(a.badge || "")) {
      set("--badge", a.badge);
      set("--badge-fg", onColor(a.badge));
    }
    const dims = SIZES[a.size];
    if (dims) {
      set("--w", `${dims[0]}px`);
      set("--h", `${dims[1]}px`);
    }
    // https only, as the API enforces; the preview's data-look skips that check.
    const logo = /^https:\/\//.test(a.logoUrl || "") ? a.logoUrl : null;
    if (logo) {
      $("header .logo").src = logo;
      $("header .logo").hidden = false;
      $(".i-logo img").src = logo;
      $(".i-logo").hidden = false;
      $(".i-chat").hidden = true;
    }
    if (ICONS[a.icon]) $(".i-chat").innerHTML = icon(ICONS[a.icon], 22, 1.5);
    if (a.title || employeeName) $(".title").textContent = a.title || employeeName;
    showHint();
  };

  /** Shows the button once its look is known; the first time this session, as the "Ask <name>" pill first. */
  let shown = false;
  const reveal = () => {
    if (shown) return;
    shown = true;
    const replay = script.dataset.intro === "replay";
    const intro =
      look.intro !== false && !isOpen && !reducedMotion() && script.dataset.intro !== "off" && (replay || read(sessionStorage, introKey) !== "1");
    if (intro) {
      if (!replay) write(sessionStorage, introKey, "1");
      const name = look.title || employeeName;
      const text = look.introText || (name ? `Ask ${name}` : "Chat with us");
      // One span per character, each typed in a little after the last (--i). Text only: never HTML.
      const label = $(".label");
      [...text].forEach((c, i) => {
        const s = document.createElement("span");
        s.className = "ch";
        s.style.setProperty("--i", String(i));
        s.textContent = c;
        label.appendChild(s);
      });
      // The sheen starts as the last letter lands and ends as the pill folds.
      wrap.style.setProperty("--sheen-delay", `${500 + text.length * 45}ms`);
      wrap.classList.add("intro");
      setTimeout(() => {
        wrap.classList.remove("intro");
        setTimeout(() => (label.textContent = ""), 600);
      }, 1400 + text.length * 45);
    }
    wrap.classList.add("ready");
  };

  window.WorkforceChat = {
    open,
    close,
    /** Switches to a visitor the website vouches for (after they sign in); the next message starts their chat. */
    identify(customer, customerHash) {
      identity = customer ? { customer, customerHash } : null;
      session = null;
      stopPolling();
      lastSeen = new Date(0).toISOString();
      answerer = null;
      agentName = null;
      typingRow.hidden = true;
      log.textContent = "";
      if (isOpen) void start().catch((err) => note(err.message));
    },
  };

  const mount = () => {
    document.body.appendChild(host);
    if (script.dataset.open === "true") void open(false);
    // If the settings are slow or fail, show the defaults rather than no button.
    setTimeout(reveal, 2500);
    fetch(`${api}/chat/${encodeURIComponent(key)}/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        employeeName = (data && data.name) || null;
        callButton.hidden = !(data && data.calls) || Boolean(voice);
        let preview = null;
        try {
          preview = script.dataset.look ? JSON.parse(script.dataset.look) : null;
        } catch {
          // a broken preview value: the saved look
        }
        look = preview || (data && data.appearance) || {};
        applyLook(look);
        // Opened before the settings arrived: the starters go under the greeting now.
        if (session && session.messages.length === 0 && !root.querySelector(".starters") && !root.querySelector(".USER")) starters();
      })
      .catch(() => {
        // defaults
      })
      .finally(reveal);
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();
